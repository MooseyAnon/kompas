import fs from 'node:fs/promises';
import {
  DOCUMENT_MAX_BYTES,
  SUPPORTED_DOCUMENT_TYPES,
} from '../../../shared/contracts';
import { extractDocx } from './extractors/docx';
import { extractPdf } from './extractors/pdf';
import {
  check,
  ExtractionError,
  type ExtractedDocument,
  type ExtractionAdapter,
} from './extractors/shared';

export {
  ExtractionError,
  type ExtractionErrorCode,
  type TextBlock,
  type ExtractedDocument,
  type ExtractionAdapter,
} from './extractors/shared';

export class PdfExtractionAdapter implements ExtractionAdapter {
  readonly mediaType = SUPPORTED_DOCUMENT_TYPES[0].mediaType;
  readonly id = 'pdfjs';

  extract(bytes: Uint8Array, signal?: AbortSignal): Promise<ExtractedDocument> {
    return extractPdf(bytes, signal);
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
