import { z } from 'zod';

/** Public API major version for the `system` module. */
export const SYSTEM_API_VERSION = 1;
export const SYSTEM_MODULE_ID = 'system';

/** `system.ping` input: no parameters. */
export const systemPingInputSchema = z.object({}).strict();

export type SystemPingInput = z.infer<typeof systemPingInputSchema>;

/**
 * `system.ping` output. `storageReady` reflects whether the local SQLite
 * database and managed file store initialised successfully on app boot.
 */
export const systemPingOutputSchema = z.object({
  appVersion: z.string().min(1),
  apiVersion: z.literal(SYSTEM_API_VERSION),
  storageReady: z.boolean(),
});

export type SystemPingOutput = z.infer<typeof systemPingOutputSchema>;

/**
 * One app-local completion bit; neither command accepts a caller-selected key.
 */
export const onboardingStatusInputSchema = z.object({}).strict();

export const onboardingStatusOutputSchema = z
  .object({ completed: z.boolean() })
  .strict();

/**
 * `system.window.control`: the window buttons drawn by the Taste theme.
 * Taste hides the native traffic lights and draws its own, so it needs to
 * minimise, go full screen and close the window itself.
 */
export const windowActionSchema = z.enum([
  'minimize',
  'toggle-full-screen',
  'close',
  'hide-native-buttons',
  'show-native-buttons',
]);
export type WindowAction = z.infer<typeof windowActionSchema>;

export const windowControlInputSchema = z
  .object({ action: windowActionSchema })
  .strict();
export type WindowControlInput = z.infer<typeof windowControlInputSchema>;

export const windowControlOutputSchema = z
  .object({ fullScreen: z.boolean() })
  .strict();
export type WindowControlOutput = z.infer<typeof windowControlOutputSchema>;
