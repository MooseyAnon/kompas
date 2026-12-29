import { z } from 'zod';
import { emailConnectRequestSchema, emailIdentifierSchema } from './email';

export const GMAIL_CONNECTOR_ID = 'gmail-imap';
export const OUTLOOK_CONNECTOR_ID = 'outlook-graph';

export const gmailSetupSchema = z
  .object({
    emailAddress: z.string().trim().email().max(254).toLowerCase(),
    appPassword: z
      .string()
      .max(64)
      .transform((value) => value.replace(/\s/g, ''))
      .pipe(z.string().regex(/^[a-zA-Z]{16}$/)),
  })
  .strict();

export const emailSetupOperationSchema = z
  .object({
    operationId: z.uuid(),
  })
  .strict();

export const gmailConnectSchema = emailConnectRequestSchema.extend({
  connectorId: z.literal(GMAIL_CONNECTOR_ID),
  setup: gmailSetupSchema,
  operationId: emailSetupOperationSchema.shape.operationId.optional(),
});

export const settingsConnectSchema = z.discriminatedUnion('connectorId', [
  gmailConnectSchema,
  emailSetupOperationSchema.extend({
    connectorId: z.literal(OUTLOOK_CONNECTOR_ID),
    setup: z.strictObject({}),
  }),
]);

export const emailLocalKeyConsentSchema = z
  .object({
    acknowledgeKeyAndCiphertextPermitDecryption: z.literal(true),
  })
  .strict();

export const emailSettingsInfoSchema = z
  .object({
    connectorId: z.literal(GMAIL_CONNECTOR_ID),
    displayName: z.literal('Gmail'),
    outlookAvailable: z.boolean(),
    storage: z.enum([
      'locked',
      'os',
      'local-key',
      'local-choice',
      'unavailable',
    ]),
    cleanupPendingAccountIds: z.array(emailIdentifierSchema),
  })
  .strict();

export type EmailSettingsInfo = z.infer<typeof emailSettingsInfoSchema>;
