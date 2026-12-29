import { z } from 'zod';
import {
  EMAIL_API_VERSION,
  emailAccountRequestSchema,
  emailAccountSchema,
  emailAccountsSchema,
  emailAccountStatusSchema,
  emailFoldersSchema,
  emailMessageSchema,
  emailPageSchema,
  emailReadRequestSchema,
  listEmailsRequestSchema,
  searchEmailsRequestSchema,
  type EmailErrorCode,
} from '../../../shared/contracts/email';
import {
  emailLocalKeyConsentSchema,
  emailSettingsInfoSchema,
  emailSetupOperationSchema,
  settingsConnectSchema,
  type EmailSettingsInfo,
} from '../../../shared/contracts/email-settings';
import type { ErrorCode } from '../../../shared/contracts/errors';
import { defineCommand, type ModuleManifest } from '../../ipc/dispatcher';
import { AppError, isAppError } from '../../ipc/errors';
import type { EmailRuntime } from './composition';
import { safeEmailError } from './email.error';

const IPC_CODES: Record<EmailErrorCode, ErrorCode> = {
  ACCOUNT_NOT_FOUND: 'NOT_FOUND',
  CONNECTOR_NOT_FOUND: 'NOT_FOUND',
  AUTHENTICATION_FAILED: 'PERMISSION_DENIED',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  CONNECTION_FAILED: 'IO_ERROR',
  TIMEOUT: 'IO_ERROR',
  RATE_LIMITED: 'IO_ERROR',
  MESSAGE_NOT_FOUND: 'NOT_FOUND',
  FOLDER_NOT_FOUND: 'NOT_FOUND',
  INVALID_QUERY: 'INVALID_INPUT',
  INVALID_CURSOR: 'INVALID_INPUT',
  UNSUPPORTED_OPERATION: 'CONFLICT',
  CANCELLED: 'CONFLICT',
  PROVIDER_ERROR: 'IO_ERROR',
  CONFLICT: 'CONFLICT',
};

const empty = z.object({}).strict();
const done = z.null();

async function mapErrors<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isAppError(error)) throw error;
    const safe = safeEmailError(error);
    throw new AppError(IPC_CODES[safe.code], safe.safeMessage);
  }
}

function setupCommands(runtime: Pick<EmailRuntime, 'ready'>) {
  let setup: { id: string; controller: AbortController } | undefined;

  return {
    'accounts.connect': defineCommand({
      input: settingsConnectSchema,
      output: emailAccountSchema,
      handle: ({ operationId, ...input }) =>
        mapErrors(async () => {
          if (setup)
            throw new AppError('CONFLICT', 'Email setup is already running.');

          const id = operationId ?? globalThis.crypto.randomUUID();
          const controller = new AbortController();
          setup = { id, controller };
          try {
            return await runtime
              .ready()
              .connect(input, { signal: controller.signal });
          } finally {
            setup = undefined;
          }
        }),
    }),
    'accounts.cancelConnect': defineCommand({
      input: emailSetupOperationSchema,
      output: done,
      handle: ({ operationId }) => {
        if (setup?.id === operationId) setup.controller.abort();
        return null;
      },
    }),
  };
}

type EmailModuleRuntime = Pick<
  EmailRuntime,
  'cached' | 'ready' | 'info' | 'unlock' | 'acceptLocalKey'
>;

export function createEmailModule(runtime: EmailModuleRuntime): ModuleManifest {
  return {
    id: 'email',
    apiMajor: EMAIL_API_VERSION,
    commands: {
      'settings.info': defineCommand({
        input: empty,
        output: emailSettingsInfoSchema,
        handle: (): Promise<EmailSettingsInfo> =>
          mapErrors((): EmailSettingsInfo => runtime.info()),
      }),
      'settings.unlock': defineCommand({
        input: empty,
        output: emailSettingsInfoSchema,
        handle: (): Promise<EmailSettingsInfo> =>
          mapErrors((): Promise<EmailSettingsInfo> => runtime.unlock()),
      }),
      'settings.acceptLocalKey': defineCommand({
        input: emailLocalKeyConsentSchema,
        output: emailSettingsInfoSchema,
        handle: () => mapErrors(() => runtime.acceptLocalKey()),
      }),
      'accounts.list': defineCommand({
        input: empty,
        output: emailAccountsSchema,
        handle: () => mapErrors(() => runtime.cached().listAccounts()),
      }),
      ...setupCommands(runtime),
      'accounts.disconnect': defineCommand({
        input: emailAccountRequestSchema,
        output: done,
        handle: (input) =>
          mapErrors(async () => {
            await runtime.ready().disconnect(input);
            return null;
          }),
      }),
      'accounts.status': defineCommand({
        input: emailAccountRequestSchema,
        output: emailAccountStatusSchema,
        handle: (input) => mapErrors(() => runtime.cached().status(input)),
      }),
      'accounts.test': defineCommand({
        input: emailAccountRequestSchema,
        output: emailAccountStatusSchema,
        handle: (input) =>
          mapErrors(() => runtime.ready().testConnection(input)),
      }),
      list: defineCommand({
        input: listEmailsRequestSchema,
        output: emailPageSchema,
        handle: (input) => mapErrors(() => runtime.ready().list(input)),
      }),
      search: defineCommand({
        input: searchEmailsRequestSchema,
        output: emailPageSchema,
        handle: (input) => mapErrors(() => runtime.ready().search(input)),
      }),
      listFolders: defineCommand({
        input: emailAccountRequestSchema,
        output: emailFoldersSchema,
        handle: (input) => mapErrors(() => runtime.ready().listFolders(input)),
      }),
      read: defineCommand({
        input: emailReadRequestSchema,
        output: emailMessageSchema,
        handle: (input) =>
          mapErrors(async () => {
            const message = await runtime.ready().read(input);
            delete message.bodyHtml;
            return message;
          }),
      }),
    },
  };
}
