import type { Browser, BrowserContext, Page } from 'playwright-core';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { WebError } from '../../web.error';
import { buildIdentity, type BrowserIdentity } from './browser-identity';
import { routeBrowserRequest } from './browser-routing';
import type { BrowserStateMode } from './types';

const LAUNCH_TIMEOUT_MS = 15_000;

/**
 * Use the installed browser's new headless code path, rather than the old
 * chrome-headless-shell. headless: false prevents Playwright from injecting
 * the old headless flag. No window-position/throttling args are needed.
 */
const NEW_HEADLESS_ARGS = ['--headless=new'];

/** Minimal surface of `playwright-core` we depend on (lazy-loaded). */
interface ChromiumLauncher {
  launch(options: {
    channel?: string;
    headless?: boolean;
    timeout?: number;
    args?: string[];
  }): Promise<Browser>;

  launchPersistentContext(
    userDataDir: string,
    options: {
      channel?: string;
      headless?: boolean;
      timeout?: number;
      args?: string[];
      acceptDownloads: boolean;
      serviceWorkers: 'block';
      bypassCSP: boolean;
      ignoreHTTPSErrors: boolean;
      javaScriptEnabled: boolean;
    },
  ): Promise<BrowserContext>;
}

export interface BrowserStateDeps {
  /** Injectable persistent launcher (defaults to lazy `playwright-core`). */
  launchChromium?: ChromiumLauncher['launchPersistentContext'];
  /** Injectable clean-slate launcher; never uses the managed profile. */
  launchCleanSlateChromium?: ChromiumLauncher['launch'];
  /** Defaults lazily to Electron's app.getPath('userData'). */
  userDataPath?: string;
}

/** Resources owned by one request, allocated before asynchronous page setup. */
export interface BrowserOperation {
  openPage(): Promise<Page>;
  applyIdentity(page: Page): Promise<void>;
  /** Also cleans up partial setup if context routing or page creation fails. */
  close(): Promise<void>;
}

/** State-specific ownership hidden from scheduling and session lifecycle code. */
export interface BrowserState {
  identity: Promise<BrowserIdentity>;
  isConnected(): boolean;
  onClose(listener: () => void): void;
  createOperation(
    identity: BrowserIdentity,
    allowLoopback: boolean,
  ): BrowserOperation;
  close(): Promise<void>;
}

export async function launchBrowserState(
  mode: BrowserStateMode,
  channel: string,
  deps: BrowserStateDeps,
): Promise<BrowserState> {
  if (mode === 'clean-slate') {
    const browser = await launchCleanSlateBrowser(channel, deps);

    return {
      identity: deriveCleanSlateIdentity(browser),
      isConnected: () => browser.isConnected(),
      onClose: (listener) => {
        browser.on('disconnected', listener);
      },
      createOperation: (identity, allowLoopback) =>
        createOperation(
          browser.newContext(contextOptions(identity)),
          'context',
          identity,
          allowLoopback,
        ),
      close: () => browser.close(),
    };
  }

  const context = await launchPersistentBrowser(channel, deps);

  try {
    // Page routes take precedence. This fallback also guards unowned pages
    // and the first popup request, which page.route cannot intercept.
    await context.route('**/*', (route) => routeBrowserRequest(route));
  } catch (error) {
    await context.close().catch(() => {});
    throw error;
  }

  return {
    identity: derivePersistentIdentity(context),
    isConnected: () => context.browser()?.isConnected() === true,
    onClose: (listener) => {
      context.on('close', listener);
    },
    createOperation: (identity, allowLoopback) =>
      createOperation(
        Promise.resolve(context),
        'page',
        identity,
        allowLoopback,
      ),
    close: () => context.close(),
  };
}

async function launchCleanSlateBrowser(
  channel: string,
  deps: BrowserStateDeps,
): Promise<Browser> {
  const options = browserLaunchOptions(channel);

  if (deps.launchCleanSlateChromium) {
    return deps.launchCleanSlateChromium(options);
  }

  const chromium = await loadChromium();

  return chromium.launch(options);
}

/** Launch with a managed, channel-specific profile that survives restarts. */
async function launchPersistentBrowser(
  channel: string,
  deps: BrowserStateDeps,
): Promise<BrowserContext> {
  const profilePath = join(
    deps.userDataPath ?? electronUserDataPath(),
    'web-browser-profiles',
    channel,
  );
  const options = {
    ...browserLaunchOptions(channel),
    ...contextOptions(),
  };

  if (deps.launchChromium) {
    return deps.launchChromium(profilePath, options);
  }

  // Keep the receiver: extracting the method breaks Playwright's internal
  // `_playwright` binding, including in the packaged main process.
  const chromium = await loadChromium();

  return chromium.launchPersistentContext(profilePath, options);
}

/**
 * Read the browser's native UA from a throwaway about:blank page and normalize
 * only the HeadlessChrome token. Preserve the installed version and native
 * client hints. Probing is best-effort; failure leaves the UA unchanged.
 * Call once on a freshly launched context, before opening operation pages.
 */
async function derivePersistentIdentity(
  context: BrowserContext,
): Promise<BrowserIdentity> {
  let probe: Page | undefined;

  try {
    // Persistent launches supply startup pages. Close them so only
    // operation-owned pages remain after the probe.
    await Promise.all(context.pages().map((page) => page.close()));
    probe = await context.newPage();

    const userAgent = await probe.evaluate(() => navigator.userAgent);

    return buildIdentity(userAgent);
  } catch {
    return {};
  } finally {
    await probe?.close().catch(() => {});
  }
}

/**
 * A persistent context cannot change its UA after launch. Apply the same
 * normalized native UA to this page without context-wide state.
 */
async function applyUserAgent(
  context: BrowserContext,
  page: Page,
  identity: BrowserIdentity,
): Promise<void> {
  if (!identity.userAgent) return;

  const session = await context.newCDPSession(page);
  await session.send('Emulation.setUserAgentOverride', {
    userAgent: identity.userAgent,
  });

  // Keep the session attached until page.close(): detaching immediately
  // resets Chrome's emulation override before navigation.
}

function electronUserDataPath(): string {
  const electron = requireFromHere('electron') as typeof import('electron');

  return electron.app.getPath('userData');
}

function browserLaunchOptions(channel: string) {
  return {
    channel,
    headless: false,
    timeout: LAUNCH_TIMEOUT_MS,
    args: NEW_HEADLESS_ARGS,
  };
}

function contextOptions(identity: BrowserIdentity = {}) {
  return {
    acceptDownloads: false,
    // Safety depends on routing every navigation/subresource through our URL
    // guard. Playwright routing cannot cover all service-worker traffic, so
    // retain this restriction until equivalent network enforcement exists.
    serviceWorkers: 'block' as const,
    bypassCSP: false,
    ignoreHTTPSErrors: false,
    javaScriptEnabled: true,
    ...(identity.userAgent ? { userAgent: identity.userAgent } : {}),
  };
}

/** The browser process is shared, but this probe's context is disposable. */
async function deriveCleanSlateIdentity(
  browser: Browser,
): Promise<BrowserIdentity> {
  let context: BrowserContext | undefined;

  try {
    context = await browser.newContext(contextOptions());
    const page = await context.newPage();
    const userAgent = await page.evaluate(() => navigator.userAgent);

    return buildIdentity(userAgent);
  } catch {
    return {};
  } finally {
    await context?.close().catch(() => {});
  }
}

function createOperation(
  contextPromise: Promise<BrowserContext>,
  ownership: 'context' | 'page',
  identity: BrowserIdentity,
  allowLoopback: boolean,
): BrowserOperation {
  const ownsContext = ownership === 'context';
  let context: BrowserContext | undefined;
  let page: Page | undefined;

  const opening = contextPromise.then(async (created) => {
    context = created;

    if (ownsContext) {
      // The whole context belongs to this operation, including popup requests.
      await context.route('**/*', (route) =>
        routeBrowserRequest(route, allowLoopback),
      );
    }

    page = await context.newPage();

    return page;
  });

  return {
    openPage: () => opening,
    applyIdentity: async (openedPage) => {
      if (!ownsContext) {
        await applyUserAgent(await contextPromise, openedPage, identity);
      }
    },
    close: async () => {
      // Cancellation/shutdown can overlap allocation. Wait for that allocation
      // before disposing it, including when page creation only partly succeeds.
      await opening.catch(() => {});

      if (ownsContext) await context?.close();
      else if (page && !page.isClosed()) await page.close();
    },
  };
}

/** Lazy-load `playwright-core` so tests and non-reader paths never import it. */
declare const __filename: string;
const requireFromHere = createRequire(__filename);

async function loadChromium(): Promise<ChromiumLauncher> {
  // A real CJS require keeps Playwright's internal wiring intact in the
  // packaged/bundled main process.
  const mod = requireFromHere('playwright-core') as {
    chromium?: ChromiumLauncher;
    default?: { chromium?: ChromiumLauncher };
  };
  const chromium = mod.chromium ?? mod.default?.chromium;

  if (!chromium) {
    throw new WebError('BROWSER_LAUNCH_FAILED');
  }

  return chromium;
}
