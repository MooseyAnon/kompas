import { chromium } from 'playwright-core';
import { createInterface } from 'node:readline/promises';

const NEW_HEADLESS_ARGS = [];
const BLOCKED_RESOURCE_TYPES = new Set(['image', 'media', 'font']);
const LAUNCH_TIMEOUT_MS = 15_000;
const NAVIGATION_TIMEOUT_MS = 30_000;

const url = process.argv[2];
const blockMediaArg = process.argv[3] ?? '0';

if (!url || !['0', '1'].includes(blockMediaArg)) {
  console.error('Usage: node scrape.mjs <url> [block-media: 0|1]');
  process.exit(1);
}

const blockMedia = blockMediaArg === '1';

async function main() {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: false,
    timeout: LAUNCH_TIMEOUT_MS,
    args: NEW_HEADLESS_ARGS,
  });

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: 'block',
      bypassCSP: false,
      ignoreHTTPSErrors: false,
      javaScriptEnabled: true,
    });

    await context.route('**/*', async (route) => {
      const resourceType = route.request().resourceType();

      if (blockMedia && BLOCKED_RESOURCE_TYPES.has(resourceType)) {
        await route.abort();
        return;
      }

      await route.continue();
    });

    const page = await context.newPage();

    page.on('download', (download) => {
      void download.cancel().catch(() => {});
    });

    page.on('popup', (popup) => {
      void popup.close().catch(() => {});
    });

    page.on('dialog', (dialog) => {
      void dialog.dismiss().catch(() => {});
    });

    console.log('Requested URL:', url);
    console.log('Block media:', blockMedia);
    console.log('User-Agent:', await page.evaluate(() => navigator.userAgent));

    const start = performance.now();

    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: NAVIGATION_TIMEOUT_MS,
    });

    console.log('\nNavigation result');
    console.log('Status:', response?.status() ?? null);
    console.log('Final URL:', page.url());
    console.log('Title:', await page.title());
    console.log('Duration:', Math.round(performance.now() - start), 'ms');

    const readline = createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    try {
      await readline.question('\nPress Enter to close the browser...');
    } finally {
      readline.close();
    }

    await context.close();
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
