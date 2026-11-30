import type { BrowserContext, Page } from 'playwright-core';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { WebError } from '../../web.error';
import { buildIdentity, type BrowserIdentity } from './browser-identity';

const LAUNCH_TIMEOUT_MS = 15_000;

/**
 * Use the installed browser's new headless code path, rather than the old
 * chrome-headless-shell. headless: false prevents Playwright from injecting
 * the old headless flag. No window-position/throttling args are needed.
 */
const NEW_HEADLESS_ARGS = ['--headless=new'];

/** Minimal surface of `playwright-core` we depend on (lazy-loaded). */
interface ChromiumLauncher {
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
  /** Injectable Chromium launcher (defaults to lazy `playwright-core`). */
  launchChromium?: ChromiumLauncher['launchPersistentContext'];
  /** Defaults lazily to Electron's app.getPath('userData'). */
  userDataPath?: string;
}

/** Launch with a managed, channel-specific profile that survives restarts. */
export async function launchPersistentBrowser(
  channel: string,
  deps: BrowserStateDeps,
): Promise<BrowserContext> {
  const profilePath = join(
    deps.userDataPath ?? electronUserDataPath(),
    'web-browser-profiles',
    channel,
  );
  const options = launchOptions(channel);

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
export async function deriveBrowserIdentity(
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
export async function applyUserAgent(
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

function launchOptions(channel: string) {
  return {
    channel,
    headless: false,
    timeout: LAUNCH_TIMEOUT_MS,
    args: NEW_HEADLESS_ARGS,
    acceptDownloads: false,
    // Safety depends on routing every navigation/subresource through our URL
    // guard. Playwright routing cannot cover all service-worker traffic, so
    // retain this restriction until equivalent network enforcement exists.
    serviceWorkers: 'block' as const,
    bypassCSP: false,
    ignoreHTTPSErrors: false,
    javaScriptEnabled: true,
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
