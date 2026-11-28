export type ExtractionErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT_DOCUMENT'
  | 'ENCRYPTED_DOCUMENT'
  | 'DOCUMENT_UNAVAILABLE'
  | 'RESOURCE_LIMIT'
  | 'CANCELLED'
  | 'EXTRACTION_FAILED';

/** Typed extraction failure; `message` equals `code` so it is safe to log. */
export class ExtractionError extends Error {
  constructor(readonly code: ExtractionErrorCode) {
    super(code);
  }
}

export interface TextBlock {
  text: string;
  kind: 'line' | 'paragraph' | 'heading';
  page?: number;
  paragraph?: number;
}

export interface ExtractedDocument {
  adapterId: string;
  adapterVersion: string;
  blocks: TextBlock[];
  text: string;
  quality: 'usable' | 'insufficient_text' | 'partial';
  warnings: string[];
  pageCount?: number;
}

/** Converts the bytes of one supported media type into bounded text blocks. */
export interface ExtractionAdapter {
  mediaType: string;
  id: string;
  extract(bytes: Uint8Array, signal?: AbortSignal): Promise<ExtractedDocument>;
}

const ADAPTER_VERSION = '1';
const MAX_TEXT = 120_000;
export const MAX_BLOCKS = 3000;
const MAX_WARNINGS = 20;

export function check(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ExtractionError('CANCELLED');
}

function classifyQuality(
  text: string,
  warnings: string[],
): ExtractedDocument['quality'] {
  if (!text) return 'insufficient_text';
  if (warnings.includes('truncated')) return 'partial';

  return 'usable';
}

/**
 * Collapse whitespace, drop empty blocks and enforce the block/text budgets.
 * Appends `truncated` / `scanned_or_image_only` to `warnings` as applicable.
 */
export function normalise(
  id: string,
  blocks: TextBlock[],
  warnings: string[],
  pageCount?: number,
  adapterVersion = ADAPTER_VERSION,
): ExtractedDocument {
  const bounded: TextBlock[] = [];
  let length = 0;

  for (const block of blocks) {
    const text = block.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;

    const exceedsBudget =
      bounded.length >= MAX_BLOCKS || length + text.length > MAX_TEXT;
    if (exceedsBudget) {
      warnings.push('truncated');
      break;
    }

    bounded.push({ ...block, text });
    length += text.length + 1;
  }

  const text = bounded.map((b) => b.text).join('\n');
  if (!text) warnings.push('scanned_or_image_only');

  return {
    adapterId: id,
    adapterVersion,
    blocks: bounded,
    text,
    quality: classifyQuality(text, warnings),
    warnings: [...new Set(warnings)].slice(0, MAX_WARNINGS),
    ...(pageCount === undefined ? {} : { pageCount }),
  };
}
