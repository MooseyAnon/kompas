import { z } from 'zod';

export const EMAIL_API_VERSION = 1;
export const EMAIL_LIMITS = {
  defaultPageSize: 50,
  maxPageSize: 100,
  operationTimeoutMs: 30_000,
  setupTimeoutMs: 120_000,
} as const;

export const EMAIL_ERROR_CODES = [
  'ACCOUNT_NOT_FOUND',
  'CONNECTOR_NOT_FOUND',
  'AUTHENTICATION_FAILED',
  'PERMISSION_DENIED',
  'CONNECTION_FAILED',
  'TIMEOUT',
  'RATE_LIMITED',
  'MESSAGE_NOT_FOUND',
  'FOLDER_NOT_FOUND',
  'INVALID_QUERY',
  'INVALID_CURSOR',
  'UNSUPPORTED_OPERATION',
  'CANCELLED',
  'PROVIDER_ERROR',
  'CONFLICT',
] as const;

export const emailErrorCodeSchema = z.enum(EMAIL_ERROR_CODES);
export type EmailErrorCode = z.infer<typeof emailErrorCodeSchema>;

export const emailErrorSchema = z
  .object({
    code: emailErrorCodeSchema,
    safeMessage: z.string(),
    retryable: z.boolean(),
    retryAfterMs: z.number().int().nonnegative().optional(),
  })
  .strict();

// Test for emptiness without changing opaque identifiers or query text.
export const emailIdentifierSchema = z
  .string()
  .refine((s) => s.trim().length > 0);
export const emailTimestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

export const emailAccountStatusSchema = z
  .object({
    state: z.enum([
      'connecting',
      'connected',
      'reauthentication_required',
      'unavailable',
      'error',
    ]),
    lastCheckedAt: emailTimestampSchema.optional(),
    failureCategory: emailErrorCodeSchema.optional(),
  })
  .strict();

export const emailAccountSchema = z
  .object({
    id: emailIdentifierSchema,
    connectorId: emailIdentifierSchema,
    emailAddress: emailIdentifierSchema,
    displayName: z.string().optional(),
    status: emailAccountStatusSchema,
    createdAt: emailTimestampSchema,
  })
  .strict();

export const emailAddressSchema = z
  .object({
    address: emailIdentifierSchema,
    displayName: z.string().optional(),
  })
  .strict();

export const emailFolderSchema = z
  .object({
    id: emailIdentifierSchema,
    name: z.string(),
    parentId: emailIdentifierSchema.optional(),
    role: z
      .enum(['inbox', 'sent', 'drafts', 'archive', 'trash', 'spam', 'other'])
      .optional(),
    selectable: z.boolean(),
  })
  .strict();

export const emailAttachmentSchema = z
  .object({
    id: emailIdentifierSchema,
    filename: z.string(),
    mimeType: z.string().optional(),
    sizeBytes: z.number().int().nonnegative().optional(),
  })
  .strict();

export const emailSummarySchema = z
  .object({
    id: emailIdentifierSchema,
    accountId: emailIdentifierSchema,
    folderIds: z.array(emailIdentifierSchema).default([]),
    internetMessageId: z.string().optional(),
    threadId: z.string().optional(),
    subject: z.string(),
    from: emailAddressSchema.optional(),
    to: z.array(emailAddressSchema).default([]),
    receivedAt: emailTimestampSchema,
    sentAt: emailTimestampSchema.optional(),
    isRead: z.boolean(),
    hasAttachments: z.boolean().optional(),
  })
  .strict();

/** HTML is untrusted; callers must never automatically render or fetch it. */
export const emailMessageSchema = emailSummarySchema
  .extend({
    bodyText: z.string(),
    bodyHtml: z.string().optional(),
    cc: z.array(emailAddressSchema).default([]),
    bcc: z.array(emailAddressSchema).default([]),
    replyTo: z.array(emailAddressSchema).default([]),
    attachments: z.array(emailAttachmentSchema).default([]),
  })
  .strict();

/**
 * Provider/connector-defined order, with no chronological or relevance guarantee.
 * The requested limit is a maximum. Partial or empty pages can have a cursor;
 * only null indicates exhaustion of the provider's usable results, not truncation.
 * Opaque cursors can expire and do not guarantee a snapshot of a mutable mailbox.
 */
export const emailPageSchema = z
  .object({
    items: z
      .array(emailSummarySchema)
      .max(EMAIL_LIMITS.maxPageSize)
      .default([]),
    nextCursor: emailIdentifierSchema.nullable(),
  })
  .strict();

export const emailFoldersSchema = z.array(emailFolderSchema).default([]);
export const emailAccountsSchema = z.array(emailAccountSchema).default([]);
export const emailAccountRequestSchema = z
  .object({
    accountId: emailIdentifierSchema,
  })
  .strict();
export const emailReadRequestSchema = emailAccountRequestSchema
  .extend({
    messageId: emailIdentifierSchema,
  })
  .strict();
export const emailConnectRequestSchema = z
  .object({
    connectorId: emailIdentifierSchema,
    setup: z.unknown(),
  })
  .strict();

const listShape = {
  accountId: emailIdentifierSchema,
  folderId: emailIdentifierSchema.optional(),
  receivedAfter: emailTimestampSchema.optional(),
  receivedBefore: emailTimestampSchema.optional(),
  /** Maximum number of summaries per page. */
  limit: z
    .number()
    .int()
    .positive()
    .max(EMAIL_LIMITS.maxPageSize)
    .default(EMAIL_LIMITS.defaultPageSize),
  cursor: emailIdentifierSchema.optional(),
};

function validRange(value: {
  receivedAfter?: string;
  receivedBefore?: string;
}): boolean {
  return (
    !value.receivedAfter ||
    !value.receivedBefore ||
    value.receivedAfter < value.receivedBefore
  );
}

export const listEmailsRequestSchema = z
  .object(listShape)
  .strict()
  .refine(validRange);
/**
 * AND all explicit constraints. Received bounds are exact (inclusive lower,
 * exclusive upper). Text is data for provider-native matching: sender (`from`),
 * recipient (`to`), subject, body and general text (`query`, which may include
 * headers or other provider-supported content). Matches need not be literal,
 * portable across providers or reproducible against read results.
 */
export const searchEmailsRequestSchema = z
  .object({
    ...listShape,
    from: emailIdentifierSchema.optional(),
    to: emailIdentifierSchema.optional(),
    subject: emailIdentifierSchema.optional(),
    body: emailIdentifierSchema.optional(),
    query: emailIdentifierSchema.optional(),
  })
  .strict()
  .refine(validRange)
  .refine((value) =>
    Boolean(
      value.folderId ||
      value.receivedAfter ||
      value.receivedBefore ||
      value.from ||
      value.to ||
      value.subject ||
      value.body ||
      value.query,
    ),
  );

export type EmailAccount = z.infer<typeof emailAccountSchema>;
export type EmailAccountStatus = z.infer<typeof emailAccountStatusSchema>;
export type EmailAddress = z.infer<typeof emailAddressSchema>;
export type EmailFolder = z.infer<typeof emailFolderSchema>;
export type EmailAttachment = z.infer<typeof emailAttachmentSchema>;
export type EmailSummary = z.infer<typeof emailSummarySchema>;
export type EmailMessage = z.infer<typeof emailMessageSchema>;
export type EmailPage = z.infer<typeof emailPageSchema>;
export type EmailAccountRequest = z.infer<typeof emailAccountRequestSchema>;
export type EmailReadRequest = z.infer<typeof emailReadRequestSchema>;
export type EmailConnectRequest = z.infer<typeof emailConnectRequestSchema>;
export type ListEmailsRequest = z.input<typeof listEmailsRequestSchema>;
export type SearchEmailsRequest = z.input<typeof searchEmailsRequestSchema>;
export type EmailListQuery = z.output<typeof listEmailsRequestSchema>;
export type EmailSearchQuery = z.output<typeof searchEmailsRequestSchema>;
