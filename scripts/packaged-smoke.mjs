// Packaged macOS journeys run against disposable user data, never a developer profile.
import { runSmoke } from './smoke-lifecycle.mjs';
import { createHarness } from './smoke/harness.mjs';
import { coreSmoke } from './smoke/core.mjs';

const journeys = {
  core: coreSmoke,
};

const phase = process.argv[2];
const harness = createHarness(phase);

await runSmoke(harness.lifecycle, async () => {
  if (process.argv.length !== 3 || !Object.hasOwn(journeys, phase)) {
    throw new Error(
      `Usage: node scripts/packaged-smoke.mjs ${Object.keys(journeys).join('|')}`,
    );
  }

  try {
    await journeys[phase](harness);
    harness.assertNoRendererErrors();
    console.log(`[smoke] ${phase.toUpperCase()} PASSED`);
  } catch (error) {
    try {
      await harness.captureFailure();
    } catch {
      console.error('[smoke] Failure artifacts unavailable');
    }

    throw error;
  } finally {
    await harness.close();
  }
});
