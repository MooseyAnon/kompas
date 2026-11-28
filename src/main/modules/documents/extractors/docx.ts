import mammoth from 'mammoth';
import JSZip from 'jszip';
import {
  check,
  ExtractionError,
  normalise,
  type ExtractedDocument,
  type TextBlock,
} from './shared';

type ZipEntry = JSZip.JSZipObject;

const MAX_ZIP_ENTRIES = 150;
const MAX_UNCOMPRESSED = 32 * 1024 * 1024;
const DOCX_REQUIRED_ENTRIES = ['word/document.xml', '[Content_Types].xml'];

/**
 * JSZip keeps the central-directory size on a private field. An entry without
 * it is treated as over the limit so unknown sizes are never trusted.
 */
function declaredUncompressedSize(entry: ZipEntry): number {
  const internal = entry as unknown as {
    _data?: { uncompressedSize?: number };
  };

  return internal._data?.uncompressedSize ?? MAX_UNCOMPRESSED + 1;
}

/** Reject zip bombs, path traversal and archives missing DOCX parts. */
function assertSafeDocxArchive(zip: JSZip): void {
  const entries = Object.values(zip.files).filter((entry) => !entry.dir);

  const hasUnsafePath = entries.some(
    (entry) => entry.name.includes('..') || entry.name.startsWith('/'),
  );
  if (entries.length > MAX_ZIP_ENTRIES || hasUnsafePath) {
    throw new ExtractionError('RESOURCE_LIMIT');
  }

  let inflated = 0;
  for (const entry of entries) {
    inflated += declaredUncompressedSize(entry);
    if (inflated > MAX_UNCOMPRESSED) {
      throw new ExtractionError('RESOURCE_LIMIT');
    }
  }

  if (!DOCX_REQUIRED_ENTRIES.every((name) => zip.file(name))) {
    throw new ExtractionError('CORRUPT_DOCUMENT');
  }
}

async function loadZip(bytes: Uint8Array): Promise<JSZip> {
  try {
    // CRC validation inflates every entry before we can enforce size limits.
    return await JSZip.loadAsync(bytes);
  } catch {
    throw new ExtractionError('CORRUPT_DOCUMENT');
  }
}

/** DOCX raw-text extraction via mammoth, after archive safety checks. */
export async function extractDocx(
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<ExtractedDocument> {
  check(signal);

  const zip = await loadZip(bytes);
  assertSafeDocxArchive(zip);
  check(signal);

  try {
    const result = await mammoth.extractRawText({
      buffer: Buffer.from(bytes),
    });
    check(signal);

    const blocks: TextBlock[] = result.value
      .split(/\n+/)
      .map((text, paragraph) => ({
        text,
        kind: 'paragraph' as const,
        paragraph,
      }));
    const warnings = result.messages.length ? ['format_warning'] : [];

    return normalise('mammoth', blocks, warnings);
  } catch {
    if (signal?.aborted) throw new ExtractionError('CANCELLED');
    throw new ExtractionError('CORRUPT_DOCUMENT');
  }
}
