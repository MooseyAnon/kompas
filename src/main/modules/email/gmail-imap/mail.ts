import type {
  FetchMessageObject,
  MessageAddressObject,
  MessageStructureObject,
} from 'imapflow';
import { MailParser, type MessageText } from 'mailparser';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import type {
  EmailAddress,
  EmailAttachment,
  EmailMessage,
  EmailSummary,
} from '../../../../shared/contracts/email';
import type { EmailOperationContext } from '../connector';
import { EmailError } from '../email.error';
import { checkOperation } from './errors';
import { folderId, messageId } from './identity';

type TextPart = MessageStructureObject & { includeText: boolean };
type HtmlNode = DefaultTreeAdapterTypes.Node;
type DecodedBody = Pick<EmailMessage, 'bodyText' | 'bodyHtml'>;

interface MimeParts {
  text: TextPart[];
  attachments: EmailAttachment[];
  hasAttachments: boolean;
}

interface TextPartEncoding {
  encoding: string;
  charset: string;
}

export const MAX_TEXT_BYTES = 1024 * 1024;

const MAX_MIME_NODES = 128;
const MAX_MIME_DEPTH = 16;
const MAX_TEXT_PARTS = 32;
const PARSE_TIMEOUT_MS = 2000;
const MAX_HTML_NODES = 20_000;
const MAX_HTML_DEPTH = 64;

const TEXT_MIME_TYPES = ['text/plain', 'text/html'];
const UNENCODED_TRANSFERS = ['7bit', '8bit', 'binary'];
const SUPPORTED_TRANSFERS = [
  ...UNENCODED_TRANSFERS,
  'base64',
  'quoted-printable',
];

const OMITTED_HTML_ELEMENTS = ['script', 'style', 'template', 'head'];
const BLOCK_HTML_ELEMENTS = ['p', 'div', 'li', 'br', 'tr', 'h1', 'h2', 'h3'];

function attachmentMetadata(
  part: MessageStructureObject,
  mimeType: string,
  filename: string | undefined,
): EmailAttachment {
  const encoding = part.encoding?.toLowerCase() ?? '7bit';
  const hasDecodedSize =
    UNENCODED_TRANSFERS.includes(encoding) &&
    part.size !== undefined &&
    Number.isSafeInteger(part.size) &&
    part.size >= 0;

  return {
    id: `part:${part.part ?? '1'}`,
    filename: filename ?? '',
    mimeType,
    ...(hasDecodedSize ? { sizeBytes: part.size } : {}),
  };
}

function selectAlternatives(children: TextPart[][]): TextPart[] {
  const plain = children.findLast((parts) =>
    parts.some(
      (part) => part.type.toLowerCase() === 'text/plain' && part.includeText,
    ),
  );
  const html = children.findLast((parts) =>
    parts.some((part) => part.type.toLowerCase() === 'text/html'),
  );
  const preferred = plain ?? html;

  return children.flatMap((parts) => {
    if (parts !== plain && parts !== html) {
      return [];
    }

    return parts.map((part) => ({
      ...part,
      includeText: parts === preferred && part.includeText,
    }));
  });
}

function validateTextParts(parts: TextPart[]): void {
  if (parts.length > MAX_TEXT_PARTS) {
    throw new EmailError('UNSUPPORTED_OPERATION');
  }

  for (const part of parts) {
    if (part.part && !/^\d+(\.\d+)*$/.test(part.part)) {
      throw new EmailError('PROVIDER_ERROR');
    }

    if (
      part.size !== undefined &&
      (!Number.isSafeInteger(part.size) || part.size < 0)
    ) {
      throw new EmailError('PROVIDER_ERROR');
    }
  }
}

export function addresses(values?: MessageAddressObject[]): EmailAddress[] {
  return (values ?? []).flatMap((value) => {
    if (!value.address?.trim()) {
      return [];
    }

    return [
      {
        address: value.address,
        ...(value.name ? { displayName: value.name } : {}),
      },
    ];
  });
}

export function mimeParts(
  root: MessageStructureObject | undefined,
  collectAttachments = true,
): MimeParts {
  if (!root) {
    throw new EmailError('PROVIDER_ERROR');
  }

  const attachments: EmailAttachment[] = [];
  let hasAttachments = false;
  let nodes = 0;

  function walk(node: MessageStructureObject, depth: number): TextPart[] {
    if (++nodes > MAX_MIME_NODES || depth > MAX_MIME_DEPTH) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    const type = node.type.toLowerCase();
    const filename =
      node.dispositionParameters?.filename ?? node.parameters?.name;
    const isAttachment =
      node.disposition === 'attachment' ||
      Boolean(filename) ||
      (node.disposition === 'inline' && Boolean(node.id)) ||
      (!type.startsWith('multipart/') && !TEXT_MIME_TYPES.includes(type));

    if (isAttachment) {
      hasAttachments = true;
      if (collectAttachments) {
        attachments.push(attachmentMetadata(node, type, filename));
      }

      return [];
    }

    if (node.childNodes) {
      const children = node.childNodes.map((child) => walk(child, depth + 1));

      return type === 'multipart/alternative'
        ? selectAlternatives(children)
        : children.flat();
    }

    if (!TEXT_MIME_TYPES.includes(type)) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    return [{ ...node, includeText: true }];
  }

  const text = walk(root, 0);

  validateTextParts(text);

  return { text, attachments, hasAttachments };
}

export function summary(
  raw: FetchMessageObject,
  accountId: string,
  path: string,
  validity: string,
  hasAttachments: boolean,
): EmailSummary {
  const received = raw.internalDate && new Date(raw.internalDate);

  if (
    !received ||
    !Number.isFinite(received.getTime()) ||
    !raw.envelope ||
    !raw.flags
  ) {
    throw new EmailError('PROVIDER_ERROR');
  }

  const envelope = raw.envelope;
  const sent = envelope.date && new Date(envelope.date);

  return {
    id: messageId(accountId, path, validity, raw.uid),
    accountId,
    folderIds: [folderId(path)],
    subject: envelope.subject ?? '',
    from: addresses(envelope.from)[0],
    to: addresses(envelope.to),
    receivedAt: received.toISOString(),
    ...(sent && Number.isFinite(sent.getTime())
      ? { sentAt: sent.toISOString() }
      : {}),
    ...(envelope.messageId ? { internetMessageId: envelope.messageId } : {}),
    isRead: raw.flags.has('\\Seen'),
    hasAttachments,
  };
}

function decodeTransfer(bytes: Buffer, encoding: string): Buffer {
  if (encoding === 'base64') {
    const wire = bytes.toString('latin1').replace(/[\r\n\t ]/g, '');
    const decoded = Buffer.from(wire, 'base64');

    if (decoded.toString('base64') !== wire) {
      throw new EmailError('PROVIDER_ERROR');
    }

    return decoded;
  }

  if (encoding === 'quoted-printable') {
    const wire = bytes.toString('latin1');

    if (/=(?![\da-f]{2}|\r?\n)/i.test(wire)) {
      throw new EmailError('PROVIDER_ERROR');
    }

    return Buffer.from(
      wire
        .replace(/=\r?\n/g, '')
        .replace(/=([\da-f]{2})/gi, (_, hex: string) =>
          String.fromCharCode(parseInt(hex, 16)),
        ),
      'latin1',
    );
  }

  return bytes;
}

function validateTextPart(
  part: MessageStructureObject,
  bytes: Buffer,
): TextPartEncoding {
  if (
    bytes.length > MAX_TEXT_BYTES ||
    (part.size !== undefined && bytes.length !== part.size)
  ) {
    throw new EmailError('UNSUPPORTED_OPERATION');
  }

  const encoding = part.encoding?.toLowerCase() ?? '7bit';

  if (!SUPPORTED_TRANSFERS.includes(encoding)) {
    throw new EmailError('UNSUPPORTED_OPERATION');
  }

  const charset = part.parameters?.charset ?? 'utf-8';

  if (!/^[\w.-]{1,64}$/.test(charset)) {
    throw new EmailError('PROVIDER_ERROR');
  }

  let decoder: TextDecoder;

  try {
    // Fail on unknown character sets instead of mailparser's fallback decoding.
    decoder = new TextDecoder(charset, { fatal: true });
  } catch {
    throw new EmailError('UNSUPPORTED_OPERATION');
  }

  const decoded = decodeTransfer(bytes, encoding);

  try {
    decoder.decode(decoded);
  } catch {
    throw new EmailError('PROVIDER_ERROR');
  }

  return { encoding, charset };
}

/** Parse only selected, bounded text leaves, never an original message or file. */
export function parseTextPart(
  part: MessageStructureObject,
  bytes: Buffer,
  ctx: EmailOperationContext,
): Promise<MessageText> {
  const { encoding, charset } = validateTextPart(part, bytes);
  const parseDeadline = Math.min(ctx.deadline, Date.now() + PARSE_TIMEOUT_MS);

  return new Promise((resolve, reject) => {
    const parser = new MailParser({
      skipImageLinks: true,
      skipTextToHtml: true,
      skipTextLinks: true,
      skipHtmlToText: true,
      maxHtmlLengthToParse: MAX_TEXT_BYTES,
    });
    let result: MessageText | undefined;

    const fail = (code: 'TIMEOUT' | 'CANCELLED' | 'PROVIDER_ERROR') => {
      parser.destroy();
      reject(new EmailError(code));
    };

    const onAbort = () => {
      const timedOut =
        ctx.signal.reason instanceof EmailError &&
        ctx.signal.reason.code === 'TIMEOUT';

      fail(timedOut ? 'TIMEOUT' : 'CANCELLED');
    };

    const timer = setTimeout(
      () => fail('TIMEOUT'),
      Math.max(0, parseDeadline - Date.now()),
    );
    ctx.signal.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    };

    parser.once('close', cleanup);
    parser.once('error', () => fail('PROVIDER_ERROR'));
    parser.on('data', (value) => {
      if (value.type !== 'text') {
        value.content.destroy();
        value.release?.();
        fail('PROVIDER_ERROR');

        return;
      }

      result = value;
    });
    parser.once('end', () => {
      cleanup();

      if (Date.now() >= parseDeadline) {
        reject(new EmailError('TIMEOUT'));
      } else if (result) {
        resolve(result);
      } else {
        reject(new EmailError('PROVIDER_ERROR'));
      }
    });

    if (ctx.signal.aborted) {
      onAbort();

      return;
    }

    parser.end(
      Buffer.concat([
        Buffer.from(
          `Content-Type: ${part.type}; charset="${charset}"\r\n` +
            `Content-Transfer-Encoding: ${encoding}\r\n\r\n`,
        ),
        bytes,
      ]),
    );
  });
}

export async function decodeBodyParts(
  parts: TextPart[],
  fetched: FetchMessageObject,
  ctx: EmailOperationContext,
): Promise<DecodedBody> {
  const bodyText: string[] = [];
  const html: string[] = [];
  let totalBytes = 0;

  for (const part of parts) {
    const bytes = fetched.bodyParts?.get(part.part ?? '1');

    if (!bytes) {
      throw new EmailError('PROVIDER_ERROR');
    }

    totalBytes += bytes.length;

    if (totalBytes > MAX_TEXT_BYTES) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    const parsed = await parseTextPart(part, bytes, ctx);

    checkOperation(ctx);

    if (part.type.toLowerCase() === 'text/plain') {
      if (part.includeText) {
        bodyText.push(parsed.text ?? '');
      }

      continue;
    }

    if (typeof parsed.html !== 'string') {
      throw new EmailError('PROVIDER_ERROR');
    }

    html.push(parsed.html);

    // Preserve HTML traversal bounds even when plain text wins the alternative.
    const derived = htmlText(parsed.html, ctx, part.includeText);
    if (part.includeText) bodyText.push(derived);
  }

  return {
    bodyText: bodyText.join('\n'),
    ...(html.length ? { bodyHtml: html.join('\n') } : {}),
  };
}

/** No DOM execution, URL resolution or resource loading. Fail before truncating. */
function htmlText(
  html: string,
  ctx: EmailOperationContext,
  derive: boolean,
): string {
  const output: string[] | undefined = derive ? [] : undefined;
  let nodes = 0;

  function walk(node: HtmlNode, depth: number): void {
    if (++nodes > MAX_HTML_NODES || depth > MAX_HTML_DEPTH) {
      throw new EmailError('UNSUPPORTED_OPERATION');
    }

    if (Date.now() >= ctx.deadline) {
      throw new EmailError('TIMEOUT');
    }

    if (ctx.signal.aborted) {
      throw new EmailError('CANCELLED');
    }

    if (OMITTED_HTML_ELEMENTS.includes(node.nodeName)) {
      return;
    }

    if ('value' in node) {
      output?.push(node.value);
    }

    if (!('childNodes' in node)) {
      return;
    }

    const isBlock = output && BLOCK_HTML_ELEMENTS.includes(node.nodeName);

    if (isBlock) {
      output?.push('\n');
    }

    for (const child of node.childNodes) {
      walk(child, depth + 1);
    }

    if (output && 'attrs' in node && node.nodeName === 'a') {
      const href = node.attrs.find((attr) => attr.name === 'href')?.value;

      if (href && /^(https?:|mailto:)/i.test(href)) {
        output.push(` (${href})`);
      }
    }

    if (isBlock) {
      output?.push('\n');
    }
  }

  walk(parseFragment(html), 0);

  return output?.join('').replace(/\s+/g, ' ').trim() ?? '';
}
