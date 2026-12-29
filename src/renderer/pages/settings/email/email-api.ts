import { z, type ZodType } from 'zod';
import {
  EMAIL_API_VERSION,
  emailAccountSchema,
  emailAccountsSchema,
  emailAccountStatusSchema,
  emailFoldersSchema,
  emailMessageSchema,
  emailPageSchema,
  type EmailReadRequest,
  type ListEmailsRequest,
  type SearchEmailsRequest,
} from '../../../../shared/contracts/email';
import {
  emailSettingsInfoSchema,
  GMAIL_CONNECTOR_ID,
  OUTLOOK_CONNECTOR_ID,
  type EmailSettingsInfo,
} from '../../../../shared/contracts/email-settings';
import { ApiError, request } from '../../../api';

async function emailRequest<T>(
  action: string,
  schema: ZodType<T>,
  payload = {},
): Promise<T> {
  const response = await request({
    module: 'email',
    version: EMAIL_API_VERSION,
    action,
    payload,
  });
  if (!response.ok)
    throw new ApiError(response.error.code, response.error.message);

  const parsed = schema.safeParse(response.data);
  if (!parsed.success) throw new Error('Invalid email response');
  return parsed.data;
}

const done = z.null();

export const emailApi = {
  info: () => emailRequest('settings.info', emailSettingsInfoSchema),
  unlock: (): Promise<EmailSettingsInfo> =>
    emailRequest('settings.unlock', emailSettingsInfoSchema),
  acceptLocalKey: () =>
    emailRequest('settings.acceptLocalKey', emailSettingsInfoSchema, {
      acknowledgeKeyAndCiphertextPermitDecryption: true,
    }),
  accounts: () => emailRequest('accounts.list', emailAccountsSchema),
  connect: (
    setup: { emailAddress: string; appPassword: string },
    operationId: string,
  ) =>
    emailRequest('accounts.connect', emailAccountSchema, {
      connectorId: GMAIL_CONNECTOR_ID,
      setup,
      operationId,
    }),
  connectOutlook: (operationId: string) =>
    emailRequest('accounts.connect', emailAccountSchema, {
      connectorId: OUTLOOK_CONNECTOR_ID,
      setup: {},
      operationId,
    }),
  cancelConnect: (operationId: string) =>
    emailRequest('accounts.cancelConnect', done, { operationId }),
  disconnect: (accountId: string) =>
    emailRequest('accounts.disconnect', done, { accountId }),
  status: (accountId: string) =>
    emailRequest('accounts.status', emailAccountStatusSchema, { accountId }),
  test: (accountId: string) =>
    emailRequest('accounts.test', emailAccountStatusSchema, { accountId }),
  folders: (accountId: string) =>
    emailRequest('listFolders', emailFoldersSchema, { accountId }),
  list: (input: ListEmailsRequest) =>
    emailRequest('list', emailPageSchema, input),
  search: (input: SearchEmailsRequest) =>
    emailRequest('search', emailPageSchema, input),
  read: (input: EmailReadRequest) =>
    emailRequest('read', emailMessageSchema, input),
};
