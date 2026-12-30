import { chromium, type Browser } from 'playwright-core';
import type { CvSnapshot } from '../../../../shared/contracts/cv';
import { AppError } from '../../../ipc/errors';
import {
  createBrowserResolver,
  selectLaunchableBrowser,
  type LaunchChannel,
} from '../../web/adapters/playwright/browser-resolver';
import { renderCvPreview } from './templates';

const LAUNCH_TIMEOUT_MS = 10_000;
const RENDER_TIMEOUT_MS = 20_000;

export type CvPdfRenderer = (
  snapshot: CvSnapshot,
  signal?: AbortSignal,
) => Promise<Buffer>;

/** Print from a dedicated, disposable browser; never borrow the discovery session. */
export async function renderCvPdf(
  snapshot: CvSnapshot,
  signal?: AbortSignal,
): Promise<Buffer> {
  assertNotCancelled(signal);
  const html = renderCvPreview(snapshot);
  const browserChoice = selectLaunchableBrowser(
    createBrowserResolver().discover(),
  );
  if (!browserChoice?.channel) {
    throw new AppError(
      'IO_ERROR',
      'Install Google Chrome or Microsoft Edge to generate a CV PDF.',
    );
  }

  const deadline = AbortSignal.timeout(RENDER_TIMEOUT_MS);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const browser = await launchPrinter(browserChoice.channel, signal);
  let closing: Promise<void> | undefined;
  const close = (): void => {
    closing ??= browser.close();
  };

  stop.addEventListener('abort', close, { once: true });
  try {
    stop.throwIfAborted();
    const pdf = await printHtml(browser, html);
    stop.throwIfAborted();

    return pdf;
  } catch {
    assertNotCancelled(signal);
    throw new AppError(
      'IO_ERROR',
      deadline.aborted
        ? 'Generating the CV PDF timed out. Try again with a shorter CV.'
        : 'The browser could not print this CV. Update Chrome or Edge and try again.',
    );
  } finally {
    stop.removeEventListener('abort', close);
    close();
    await closing;
  }
}

function assertNotCancelled(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw new AppError('IO_ERROR', 'CV PDF generation was cancelled.');
}

async function launchPrinter(
  channel: LaunchChannel,
  signal?: AbortSignal,
): Promise<Browser> {
  try {
    return await chromium.launch({
      channel,
      headless: true,
      chromiumSandbox: true,
      timeout: LAUNCH_TIMEOUT_MS,
    });
  } catch {
    assertNotCancelled(signal);
    throw new AppError(
      'IO_ERROR',
      'Could not start the PDF browser. Check your Chrome or Edge installation.',
    );
  }
}

async function printHtml(browser: Browser, html: string): Promise<Buffer> {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    serviceWorkers: 'block',
    acceptDownloads: false,
    offline: true,
  });
  await context.route('**/*', (route): Promise<void> => route.abort());

  const page = await context.newPage();
  await page.emulateMedia({ media: 'print' });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(async (): Promise<void> => {
    await document.fonts.ready;
  });

  return page.pdf({ preferCSSPageSize: true, tagged: true });
}
