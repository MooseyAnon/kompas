import type { Page } from 'playwright-core';
import type {
  BrowserInfo,
  WebBrowserId,
} from '../../../../../shared/contracts';
import { WEB_LIMITS } from '../../../../../shared/contracts';
import { WebError } from '../../web.error';
import {
  createBrowserResolver,
  selectLaunchableBrowser,
  type InstalledBrowser,
  type PlatformBrowserResolver,
} from './browser-resolver';
import { BrowserSession } from './browser-session';
import { routeBrowserRequest } from './browser-routing';
import type { BrowserOperation, BrowserStateDeps } from './browser-state';
import {
  DUCKDUCKGO_EXTRACTION,
  SEARCH_READY_SELECTOR,
} from './search-strategy';
import type {
  BrowserEngine,
  BrowserInventory,
  BrowserStateMode,
  OpenPageOptions,
  PageHandle,
  SearchExtraction,
} from './types';

export { BROWSER_IDLE_MS } from './browser-session';

const MAX_ACTIVE_PAGES = 2;
const MAX_QUEUED_PAGES = 8;

/** Upper bound on waiting for the search results view to render. */
const SEARCH_READY_MAX_MS = 10_000;

/** Short settle so a just-appeared result is fully populated before read. */
const SEARCH_SETTLE_MS = 500;

export interface PlaywrightEngineDeps extends BrowserStateDeps {
  resolver?: PlatformBrowserResolver;
}

/**
 * Production {@link BrowserEngine} backed by `playwright-core` driving an
 * **installed** Chrome/Edge via launch channels. No browser is bundled or
 * downloaded. Playwright types stay within this adapter.
 */
export function createPlaywrightEngine(
  deps: PlaywrightEngineDeps = {},
): BrowserEngine {
  const engine = new PlaywrightEngine(deps);

  return {
    inventory: (options) => engine.inventory(options),
    open: (url, options) => engine.open(url, options),
    shutdown: () => engine.shutdown(),
  };
}

class PlaywrightEngine {
  private readonly resolver: PlatformBrowserResolver;
  private readonly sessions: Record<BrowserStateMode, BrowserSession>;
  private stopped = false;
  /** Page slots currently held by open operations. */
  private active = 0;
  private readonly cleanups = new Set<() => Promise<void>>();
  /** FIFO of slot grants for operations waiting on {@link MAX_ACTIVE_PAGES}. */
  private readonly waiting: Array<() => void> = [];

  constructor(deps: PlaywrightEngineDeps) {
    this.resolver = deps.resolver ?? createBrowserResolver();
    this.sessions = {
      'clean-slate': new BrowserSession('clean-slate', deps),
      persistent: new BrowserSession('persistent', deps),
    };
  }

  async inventory(
    options: { verifyLaunch?: boolean } = {},
  ): Promise<BrowserInventory> {
    const installed = this.resolver.discover();
    const selected = selectLaunchableBrowser(installed);
    const verifyLaunch = options.verifyLaunch === true;
    const verified =
      verifyLaunch && selected?.channel
        ? await this.sessions['clean-slate'].verifyLaunch(selected.channel)
        : false;

    const browsers = installed
      .slice(0, WEB_LIMITS.maxBrowsers)
      .map((browser) =>
        describeBrowser(
          browser,
          verifyLaunch && browser.id === selected?.id,
          verified,
        ),
      );

    return {
      browsers,
      ...(selected ? { selectedId: selected.id } : {}),
    };
  }

  async open(url: string, options: OpenPageOptions): Promise<PageHandle> {
    const selected = selectLaunchableBrowser(this.resolver.discover());
    if (!selected?.channel) {
      throw new WebError('BROWSER_UNAVAILABLE');
    }

    const release = await this.reserve(options);
    const session = this.sessions[options.stateMode ?? 'clean-slate'];
    let retained = false;
    let operation: BrowserOperation | undefined;
    let page: Page | undefined;
    let closed = false;
    let cleanupPromise: Promise<void> | undefined;

    const onAbort = () => {
      void cleanup();
    };

    const cleanup = async () => {
      if (closed) return cleanupPromise;

      closed = true;
      options.signal.removeEventListener('abort', onAbort);

      cleanupPromise = (async () => {
        page?.removeListener('close', onAbort);

        await operation?.close().catch(() => {});

        this.cleanups.delete(cleanup);
        if (retained) session.release();

        release();
      })();

      return cleanupPromise;
    };

    try {
      this.assertUsable(options);
      session.retain();
      retained = true;

      const state = await session.acquire(selected.channel, true);
      this.assertUsable(options);

      const identity = await state.identity;
      this.assertUsable(options);

      operation = state.createOperation(
        identity,
        options.allowLoopback === true,
      );
      this.cleanups.add(cleanup);
      options.signal.addEventListener('abort', onAbort, { once: true });

      page = await operation.openPage();
      if (!closed) page.on('close', onAbort);

      this.assertUsable(options);

      await operation.applyIdentity(page);
      this.assertUsable(options);

      const handle = await navigate(page, selected, url, options);

      return { ...handle, close: cleanup };
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  async shutdown(): Promise<void> {
    this.stopped = true;

    while (this.waiting.length > 0) this.waiting[0]();

    const shutdowns = Object.values(this.sessions).map((session) =>
      session.shutdown(),
    );

    await Promise.allSettled([...this.cleanups].map((cleanup) => cleanup()));
    await Promise.all(shutdowns);
  }

  /**
   * Reserve one of the bounded page slots, waiting FIFO when all are busy.
   * Returns an idempotent release function. The caller rechecks usability
   * after this await and releases the slot on interruption.
   */
  private async reserve(options: OpenPageOptions): Promise<() => void> {
    this.assertUsable(options);

    if (this.active < MAX_ACTIVE_PAGES) {
      this.active += 1;
    } else if (this.waiting.length >= MAX_QUEUED_PAGES) {
      throw new WebError('PROVIDER_UNAVAILABLE');
    } else {
      await this.waitForSlot(options);
    }

    let released = false;

    return () => {
      if (released) return;

      released = true;
      this.releaseSlot();
    };
  }

  private waitForSlot(options: OpenPageOptions): Promise<void> {
    return waitBounded(options, (finish) => {
      const grant = () => {
        this.active += 1;
        finish();
      };
      this.waiting.push(grant);

      return () => {
        const index = this.waiting.indexOf(grant);
        if (index >= 0) this.waiting.splice(index, 1);
      };
    });
  }

  private releaseSlot(): void {
    this.active -= 1;
    this.waiting[0]?.();
  }

  private assertUsable(options: OpenPageOptions): void {
    throwIfCancelled(options.signal);

    if (this.stopped) throw new WebError('CANCELLED');

    throwIfExpired(options.deadline);
  }
}

/** Diagnostic, path-free description of one installed browser. */
function describeBrowser(
  browser: InstalledBrowser,
  isVerifiedCandidate: boolean,
  verified: boolean,
): BrowserInfo {
  let launchVerified: boolean | null = null;
  let reason: string | undefined;

  if (isVerifiedCandidate) {
    launchVerified = verified;
    if (!verified) reason = 'Installed but failed to launch.';
  } else if (browser.detected === false) {
    reason = 'Not installed.';
  } else if (!browser.supported) {
    reason = 'Not supported by the no-download browser reader.';
  }

  return {
    id: browser.id,
    displayName: browser.displayName,
    detected: browser.detected,
    supported: browser.supported,
    launchVerified,
    ...(reason ? { reason } : {}),
  };
}

async function navigate(
  page: Page,
  selected: InstalledBrowser,
  url: string,
  options: OpenPageOptions,
): Promise<Omit<PageHandle, 'close'>> {
  await page.route('**/*', (route) =>
    routeBrowserRequest(route, options.allowLoopback),
  );

  page.on('download', (download) => void download.cancel().catch(() => {}));
  page.on('popup', (popup) => void popup.close().catch(() => {}));
  page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));

  const remaining = remainingMs(options.deadline);
  let status: number | null = null;
  try {
    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: remaining,
    });
    status = response ? response.status() : null;
  } catch {
    if (options.signal.aborted) {
      throw new WebError('CANCELLED');
    }
    if (Date.now() >= options.deadline) {
      throw new WebError('TIMEOUT');
    }
    throw new WebError('NAVIGATION_FAILED');
  }

  await settlePage(page, options);

  const browserId: WebBrowserId = selected.id;
  const finalUrl = page.url();

  return {
    browserId,
    requestedUrl: url,
    finalUrl,
    status,
    title: () => page.title(),
    content: () => page.content(),
    visibleText: () =>
      page.evaluate(() => document.body?.innerText ?? '') as Promise<string>,
    extractSearch: () => extractSearch(page, options.deadline),
  };
}

/**
 * Results load via XHR after `domcontentloaded`; wait (bounded by the shared
 * deadline) for the results/no-results/challenge view so we never extract or
 * close before results render.
 */
async function extractSearch(
  page: Page,
  deadline: number,
): Promise<SearchExtraction> {
  const readyBudget = Math.min(SEARCH_READY_MAX_MS, remainingMs(deadline));
  if (readyBudget > 0) {
    await page
      .waitForSelector(SEARCH_READY_SELECTOR, { timeout: readyBudget })
      .catch(() => {});

    const settle = Math.min(SEARCH_SETTLE_MS, remainingMs(deadline));
    if (settle > 0) {
      await page.waitForTimeout(settle).catch(() => {});
    }
  }

  return page.evaluate(DUCKDUCKGO_EXTRACTION) as Promise<SearchExtraction>;
}

/** Give client-side rendering a bounded, cancellable moment to settle. */
async function settlePage(page: Page, options: OpenPageOptions): Promise<void> {
  throwIfCancelled(options.signal);
  throwIfExpired(options.deadline);

  const settleMs = options.settleMs ?? WEB_LIMITS.renderSettleMs;
  if (settleMs <= 0) return;

  await waitBounded(options, (finish) => {
    page.waitForTimeout(settleMs).then(
      () => finish(interruption(options) ?? undefined),
      () => finish(interruption(options) ?? new WebError('NAVIGATION_FAILED')),
    );

    return () => {};
  });

  throwIfCancelled(options.signal);
  throwIfExpired(options.deadline);
}

/** CANCELLED or TIMEOUT if the operation can no longer continue. */
function interruption(options: OpenPageOptions): WebError | null {
  if (options.signal.aborted) return new WebError('CANCELLED');
  if (Date.now() >= options.deadline) return new WebError('TIMEOUT');

  return null;
}

/**
 * Wait until `start` calls `finish`, rejecting with CANCELLED on abort or
 * TIMEOUT at the deadline. `start` is not called when already aborted, and
 * its returned cleanup runs exactly once when the wait settles.
 */
function waitBounded(
  options: OpenPageOptions,
  start: (finish: (error?: WebError) => void) => () => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    // Replaced by the real cleanup once `start` has registered the waiter.
    let stop: () => void = () => {};

    const finish = (error?: WebError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal.removeEventListener('abort', onAbort);
      stop();
      if (error) reject(error);
      else resolve();
    };

    const onAbort = () => finish(new WebError('CANCELLED'));
    const timer = setTimeout(
      () => finish(new WebError('TIMEOUT')),
      remainingMs(options.deadline),
    );

    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) {
      onAbort();
      return;
    }

    stop = start(finish);
    if (settled) stop();
  });
}

function remainingMs(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new WebError('CANCELLED');
  }
}

function throwIfExpired(deadline: number): void {
  if (Date.now() >= deadline) {
    throw new WebError('TIMEOUT');
  }
}
