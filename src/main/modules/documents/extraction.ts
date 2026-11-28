import fs from 'node:fs/promises';
import {
  getDocument,
  PasswordResponses,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  DOCUMENT_MAX_BYTES,
  SUPPORTED_DOCUMENT_TYPES,
} from '../../../shared/contracts';

import { extractDocx } from './extractors/docx';
import {
  check,
  ExtractionError,
  MAX_BLOCKS,
  normalise,
  type ExtractedDocument,
  type ExtractionAdapter,
  type TextBlock,
} from './extractors/shared';

export {
  ExtractionError,
  type ExtractionErrorCode,
  type TextBlock,
  type ExtractedDocument,
  type ExtractionAdapter,
} from './extractors/shared';

type PdfDocument = Awaited<ReturnType<typeof getDocument>['promise']>;
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;

const MAX_PAGES = 60;

/** Vertical distance (PDF units) beyond which text items start a new line. */
const LINE_BREAK_Y_TOLERANCE = 3;

/** Leftward jump (PDF units) treated as a return to the start of a line. */
const BACKWARD_JUMP_X_TOLERANCE = 10;

/**
 * Group one page's positioned text items into `line` blocks appended to
 * `blocks`. Stops early once the block budget is exceeded; the caller decides
 * whether to record truncation.
 */
async function collectPageLines(
  page: PdfPage,
  pageNumber: number,
  blocks: TextBlock[],
  warnings: string[],
): Promise<void> {
  const content = await page.getTextContent();
  let line = '';
  let previousX = -Infinity;
  let previousY: number | undefined;

  const flush = () => {
    if (line.trim()) {
      blocks.push({ text: line, kind: 'line', page: pageNumber });
    }
    line = '';
  };

  for (const item of content.items) {
    if (!('str' in item)) continue;

    const x = item.transform[4];
    const y = item.transform[5];

    if (previousY !== undefined) {
      const verticalGap = Math.abs(y - previousY);
      const jumpedBackwards = x < previousX - BACKWARD_JUMP_X_TOLERANCE;

      if (verticalGap > LINE_BREAK_Y_TOLERANCE || jumpedBackwards) flush();

      // Same baseline but moved left: likely multi-column text.
      if (verticalGap < LINE_BREAK_Y_TOLERANCE && jumpedBackwards) {
        warnings.push('reading_order_uncertain');
      }
    }

    line += item.str + (item.hasEOL ? '\n' : ' ');
    if (item.hasEOL) flush();

    previousX = x;
    previousY = y;

    if (blocks.length > MAX_BLOCKS) break;
  }

  flush();
  page.cleanup();
}

function isPasswordError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  return (
    error.name === 'PasswordException' ||
    String(error.message).includes(String(PasswordResponses.NEED_PASSWORD))
  );
}

function toPdfExtractionError(
  error: unknown,
  signal?: AbortSignal,
): ExtractionError {
  if (signal?.aborted) return new ExtractionError('CANCELLED');
  if (error instanceof ExtractionError) return error;
  if (isPasswordError(error)) return new ExtractionError('ENCRYPTED_DOCUMENT');

  return new ExtractionError('CORRUPT_DOCUMENT');
}

/** PDF text extraction via pdf.js, bounded by page and block limits. */
export class PdfExtractionAdapter implements ExtractionAdapter {
  readonly mediaType = SUPPORTED_DOCUMENT_TYPES[0].mediaType;
  readonly id = 'pdfjs';

  async extract(
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<ExtractedDocument> {
    check(signal);

    const task = getDocument({
      data: Uint8Array.from(bytes),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const abort = () => task.destroy();
    signal?.addEventListener('abort', abort, { once: true });

    try {
      const pdf = await task.promise;
      if (pdf.numPages > MAX_PAGES) throw new ExtractionError('RESOURCE_LIMIT');

      const blocks: TextBlock[] = [];
      const warnings: string[] = [];

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        check(signal);

        const page = await pdf.getPage(pageNumber);
        await collectPageLines(page, pageNumber, blocks, warnings);

        if (blocks.length > MAX_BLOCKS) {
          warnings.push('truncated');
          break;
        }
      }

      return normalise(this.id, blocks, warnings, pdf.numPages);
    } catch (error) {
      throw toPdfExtractionError(error, signal);
    } finally {
      signal?.removeEventListener('abort', abort);
      await task.destroy().catch(() => {});
    }
  }
}

export class DocxExtractionAdapter implements ExtractionAdapter {
  readonly mediaType = SUPPORTED_DOCUMENT_TYPES[1].mediaType;
  readonly id = 'mammoth';

  extract(bytes: Uint8Array, signal?: AbortSignal): Promise<ExtractedDocument> {
    return extractDocx(bytes, signal);
  }
}

/** Routes extraction to the single adapter registered for a media type. */
export class ExtractionRegistry {
  private readonly adapters = new Map<string, ExtractionAdapter>();

  constructor(adapters: ExtractionAdapter[]) {
    for (const adapter of adapters) {
      if (this.adapters.has(adapter.mediaType)) {
        throw new Error('Duplicate extraction media type');
      }
      this.adapters.set(adapter.mediaType, adapter);
    }
  }

  async extract(
    mediaType: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<ExtractedDocument> {
    const adapter = this.adapters.get(mediaType);
    if (!adapter) throw new ExtractionError('UNSUPPORTED_FORMAT');
    if (bytes.length > DOCUMENT_MAX_BYTES) {
      throw new ExtractionError('RESOURCE_LIMIT');
    }
    check(signal);

    return adapter.extract(bytes, signal);
  }
}

/** Read a managed file by absolute path, enforcing the document size limit. */
export async function readManagedDocument(
  path: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  check(signal);

  try {
    const stat = await fs.stat(path);
    if (!stat.isFile() || stat.size > DOCUMENT_MAX_BYTES) {
      throw new ExtractionError('RESOURCE_LIMIT');
    }

    const bytes = await fs.readFile(path, { signal });
    check(signal);

    return bytes;
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    if (signal?.aborted) throw new ExtractionError('CANCELLED');
    throw new ExtractionError('DOCUMENT_UNAVAILABLE');
  }
}
