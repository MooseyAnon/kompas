import {
  getDocument,
  PasswordResponses,
  Util,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  check,
  ExtractionError,
  MAX_BLOCKS,
  normalise,
  type ExtractedDocument,
  type TextBlock,
} from './shared';

type PdfDocument = Awaited<ReturnType<typeof getDocument>['promise']>;
type PdfPage = Awaited<ReturnType<PdfDocument['getPage']>>;
type PdfTextContent = Awaited<ReturnType<PdfPage['getTextContent']>>;
type PdfTextItem = Extract<PdfTextContent['items'][number], { str: string }>;

interface PositionedItem {
  item: PdfTextItem;
  matrix: number[];
}

/** Positions are PDF points in reading axes: x goes right, baseline goes down. */
interface TextFragment {
  text: string;
  left: number;
  right: number;
  baseline: number;
  fontSize: number;
  direction: string;
}

interface TextRow {
  fragments: TextFragment[];
  baseline: number;
  fontSize: number;
  left: number;
  right: number;
}

interface LayoutLine {
  text: string;
  left: number;
  right: number;
  baseline: number;
  fontSize: number;
}

interface ColumnSplit {
  left: LayoutLine[];
  right: LayoutLine[];
  spanning: LayoutLine[];
}

const PDF_ADAPTER_VERSION = '2';

// Bound the amount of text inspected and the number of layout subdivisions.
const MAX_PAGES = 60;
const MAX_PAGE_TEXT_ITEMS = 30_000;
const MAX_COLUMN_CANDIDATES = 128;
const MAX_LAYOUT_DEPTH = 6;

const QUARTER_TURN_RADIANS = Math.PI / 2;
const MAX_ORIENTATION_DEVIATION = 0.25;

// The bucket grid accelerates row lookup; it does not round actual positions.
const BASELINE_BUCKET_SIZE = 4;
const ROW_SEARCH_FONT_RATIO = 1.5;
const MIN_BASELINE_TOLERANCE = 2;
const BASELINE_TOLERANCE = 0.25;
const SUPERSCRIPT_SIZE_RATIO = 0.85;
const SUPERSCRIPT_OFFSET_RATIO = 0.7;
const SUPERSCRIPT_GAP_RATIO = 0.5;
const MAX_INLINE_ANNOTATION_WIDTH_RATIO = 1;

// Small gaps separate words; much larger gaps may separate columns or dates.
const WORD_GAP_RATIO = 0.18;
const MIN_OVERLAP_TOLERANCE = 2;
const OVERLAP_WIDTH_RATIO = 0.25;
const MIN_LINE_SEGMENT_GAP = 12;
const LINE_SEGMENT_GAP_RATIO = 1.8;

// A column needs repeated, vertically overlapping text on each side of a gap.
const MIN_COLUMN_LINES = 2;
const MIN_COLUMN_GAP = 18;
const COLUMN_GAP_FONT_RATIO = 1.5;
const MIN_SPANNING_ALLOWANCE = 2;
const MAX_SPANNING_RATIO = 0.2;
const SPANNING_LINE_PENALTY = 3;

// Paragraph merging is conservative so titles and separate bullets stay apart.
const MAX_HEADING_CHARS = 80;
const HEADING_SIZE_RATIO = 1.2;
const WRAP_FONT_SIZE_TOLERANCE = 0.15;
const WRAP_INDENT_TOLERANCE = 0.6;
const MAX_HANGING_INDENT_RATIO = 2;
const MIN_WRAP_LINE_HEIGHT = 0.6;
const MAX_WRAP_LINE_HEIGHT = 1.6;
const MIN_WRAP_TEXT_CHARS = 60;
const MIN_WRAP_WORDS = 4;
const WRAP_RIGHT_MARGIN_RATIO = 2;

const BULLET_PATTERN = /^(?:[•●▪◦‣∠*]|[-–—](?=\s)|\d+[.)])\s*/u;
const DATE_WORDS =
  /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|present|current|ongoing|to)\b/gi;

function median(values: number[]): number {
  if (!values.length) return 1;

  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.floor(sorted.length / 2)];
}

// ---------------------------------------------------------------------------
// Page coordinates and text orientation
// ---------------------------------------------------------------------------

/** Prefer the orientation containing the most text, rather than a caption. */
function dominantTextAngle(positioned: PositionedItem[]): number {
  const charactersByTurn = new Map<number, number>();

  for (const { item, matrix } of positioned) {
    // In an affine transform [a, b, c, d, e, f], (a, b) points along the
    // text baseline. atan2 recovers its angle; rounding groups quarter-turns.
    const textAngle = Math.atan2(matrix[1], matrix[0]);
    const quarterTurns = Math.round(textAngle / QUARTER_TURN_RADIANS);
    const characters = charactersByTurn.get(quarterTurns) ?? 0;

    charactersByTurn.set(quarterTurns, characters + item.str.length);
  }

  const rankedTurns = [...charactersByTurn].sort((a, b) => b[1] - a[1]);
  const dominantTurn = rankedTurns[0]?.[0] ?? 0;

  return dominantTurn * QUARTER_TURN_RADIANS;
}

/** Use rendered page coordinates, correcting the dominant text rotation. */
function positionFragments(
  page: PdfPage,
  items: PdfTextItem[],
  warnings: string[],
): TextFragment[] {
  // The viewport accounts for the PDF's page rotation and bottom-left origin.
  // At scale 1, distances remain in PDF points rather than screen pixels.
  const viewport = page.getViewport({ scale: 1 });
  const positioned = items.map((item) => ({
    item,
    matrix: Util.transform(viewport.transform, item.transform),
  }));

  const pageAngle = dominantTextAngle(positioned);
  const cosine = Math.cos(pageAngle);
  const sine = Math.sin(pageAngle);

  return positioned.map(({ item, matrix }): TextFragment => {
    const [baselineX, baselineY, verticalX, verticalY, originX, originY] =
      matrix;

    // A sine near zero means parallel text axes; a larger value indicates
    // slanted or perpendicular text that may not fit the page's reading order.
    const textAngle = Math.atan2(baselineY, baselineX);
    const orientationDeviation = Math.abs(Math.sin(textAngle - pageAngle));

    if (orientationDeviation > MAX_ORIENTATION_DEVIATION) {
      warnings.push('reading_order_uncertain');
    }

    // Rotate the origin by -pageAngle so normal reading always moves right
    // along x and down between baselines, even on a rotated page.
    const left = originX * cosine + originY * sine;
    const baseline = -originX * sine + originY * cosine;

    // The length of the transformed vertical basis (c, d) estimates text
    // height. Using its length also works when the page axes are rotated.
    const fontSize = Math.max(1, Math.hypot(verticalX, verticalY));

    return {
      text: item.str,
      left,
      right: left + Math.abs(item.width),
      baseline,
      fontSize,
      direction: item.dir,
    };
  });
}

// ---------------------------------------------------------------------------
// Fragments -> baseline rows -> spatially separated line segments
// ---------------------------------------------------------------------------

function sameBaseline(fragment: TextFragment, row: TextRow): boolean {
  const distance = Math.abs(fragment.baseline - row.baseline);
  const tolerance = Math.max(
    MIN_BASELINE_TOLERANCE,
    fragment.fontSize * BASELINE_TOLERANCE,
  );

  if (distance <= tolerance) return true;

  // Superscripts and subscripts are compact, smaller runs beside an existing
  // fragment. Overlap with the whole row also describes subtitles, so it is
  // not sufficient evidence that text belongs inline.
  const isSmallerText =
    fragment.fontSize < row.fontSize * SUPERSCRIPT_SIZE_RATIO;
  const isCloseVertically = distance <= row.fontSize * SUPERSCRIPT_OFFSET_RATIO;

  if (!isSmallerText || !isCloseVertically) return false;

  return row.fragments.some((anchor) => {
    const width = fragment.right - fragment.left;
    const gap = fragment.left - anchor.right;
    const isCompact =
      width <= anchor.fontSize * MAX_INLINE_ANNOTATION_WIDTH_RATIO;
    const isBesideAnchor =
      gap >= -MIN_OVERLAP_TOLERANCE &&
      gap <= anchor.fontSize * SUPERSCRIPT_GAP_RATIO;
    const isSmallerThanAnchor =
      fragment.fontSize < anchor.fontSize * SUPERSCRIPT_SIZE_RATIO;

    return isCompact && isBesideAnchor && isSmallerThanAnchor;
  });
}

function nearestRow(
  fragment: TextFragment,
  buckets: Map<number, TextRow[]>,
): TextRow | undefined {
  const bucket = Math.floor(fragment.baseline / BASELINE_BUCKET_SIZE);

  // Convert a font-relative search distance into a count of neighboring
  // buckets. Only those rows need a precise baseline/superscript comparison.
  const searchDistance = fragment.fontSize * ROW_SEARCH_FONT_RATIO;
  const bucketRadius = Math.ceil(searchDistance / BASELINE_BUCKET_SIZE);

  let nearest: TextRow | undefined;
  let nearestDistance = Infinity;

  for (let key = bucket - bucketRadius; key <= bucket + bucketRadius; key++) {
    for (const row of buckets.get(key) ?? []) {
      if (!sameBaseline(fragment, row)) continue;

      const distance = Math.abs(fragment.baseline - row.baseline);
      if (distance < nearestDistance) {
        nearest = row;
        nearestDistance = distance;
      }
    }
  }

  return nearest;
}

/** Larger text anchors rows before nearby superscripts are attached. */
function collectRows(fragments: TextFragment[]): TextRow[] {
  const buckets = new Map<number, TextRow[]>();
  const rows: TextRow[] = [];
  const bySize = [...fragments].sort((a, b) => b.fontSize - a.fontSize);

  for (const fragment of bySize) {
    const nearest = nearestRow(fragment, buckets);

    if (nearest) {
      nearest.fragments.push(fragment);
      nearest.left = Math.min(nearest.left, fragment.left);
      nearest.right = Math.max(nearest.right, fragment.right);
      continue;
    }

    const row: TextRow = {
      fragments: [fragment],
      baseline: fragment.baseline,
      fontSize: fragment.fontSize,
      left: fragment.left,
      right: fragment.right,
    };
    rows.push(row);

    const bucket = Math.floor(fragment.baseline / BASELINE_BUCKET_SIZE);
    const bucketRows = buckets.get(bucket) ?? [];

    bucketRows.push(row);
    buckets.set(bucket, bucketRows);
  }

  return rows;
}

function fragmentText(fragments: TextFragment[], warnings: string[]): string {
  const ordered = [...fragments].sort((a, b) => a.left - b.left);

  let text = '';

  for (const [index, fragment] of ordered.entries()) {
    const previous = ordered[index - 1];

    if (previous) {
      const gap = fragment.left - previous.right;
      const fontSize = Math.min(fragment.fontSize, previous.fontSize);

      // A negative gap is overlap. Allow small glyph overlaps, but warn when
      // they cover a significant portion of the narrower text fragment.
      const narrowerWidth = Math.min(
        previous.right - previous.left,
        fragment.right - fragment.left,
      );
      const overlapTolerance = Math.max(
        MIN_OVERLAP_TOLERANCE,
        narrowerWidth * OVERLAP_WIDTH_RATIO,
      );

      if (gap < -overlapTolerance) {
        warnings.push('reading_order_uncertain');
      }

      // Touching fragments may be pieces of one word. Insert a space only
      // when geometry suggests a word gap and neither side already has one.
      const needsSpace =
        gap > fontSize * WORD_GAP_RATIO &&
        !/\s$/.test(text) &&
        !/^\s/.test(fragment.text);

      if (needsSpace) text += ' ';
    }

    text += fragment.text;
  }

  // PDF.js decodes each string; separate RTL runs still need reverse x order.
  if (fragments.every((fragment) => fragment.direction === 'rtl')) {
    return [...ordered]
      .reverse()
      .map((fragment) => fragment.text)
      .join(' ');
  }

  return text.replace(/\s+/g, ' ').trim();
}

function rowSegments(row: TextRow, warnings: string[]): LayoutLine[] {
  const ordered = [...row.fragments].sort((a, b) => a.left - b.left);
  const gapLimit = Math.max(
    MIN_LINE_SEGMENT_GAP,
    row.fontSize * LINE_SEGMENT_GAP_RATIO,
  );

  // A row can contain two columns or a title and right-aligned dates. Keep
  // widely separated pieces apart until their surrounding region is known.
  const groups: TextFragment[][] = [];

  for (const fragment of ordered) {
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];

    if (previous && fragment.left - previous.right <= gapLimit) {
      group.push(fragment);
    } else {
      groups.push([fragment]);
    }
  }

  return groups.map((group) => ({
    text: fragmentText(group, warnings),
    left: Math.min(...group.map((fragment) => fragment.left)),
    right: Math.max(...group.map((fragment) => fragment.right)),
    baseline: row.baseline,
    fontSize: row.fontSize,
  }));
}

// ---------------------------------------------------------------------------
// Line segments -> columns and full-width dividing lines
// ---------------------------------------------------------------------------

/** Keep a right-aligned date rail with its titles, rather than as a column. */
function isDateLabel(text: string): boolean {
  const hasDateContent = /\d|present|current|ongoing/i.test(text);
  const nonDateContent = text
    .replace(DATE_WORDS, '')
    .replace(/[\d\s.,/–—-]/g, '');

  return hasDateContent && nonDateContent === '';
}

function splitAt(
  lines: LayoutLine[],
  gutterCenter: number,
  gutterWidth: number,
): ColumnSplit {
  // A valid gutter has whitespace on both sides of its center. Text crossing
  // that strip is considered spanning content, not assigned to either column.
  const gutterLeft = gutterCenter - gutterWidth / 2;
  const gutterRight = gutterCenter + gutterWidth / 2;

  const split: ColumnSplit = { left: [], right: [], spanning: [] };

  for (const line of lines) {
    if (line.right <= gutterLeft) {
      split.left.push(line);
    } else if (line.left >= gutterRight) {
      split.right.push(line);
    } else {
      split.spanning.push(line);
    }
  }

  return split;
}

function columnsOverlap(split: ColumnSplit): boolean {
  // Approximate vertical extents using font height above each baseline.
  const bounds = (lines: LayoutLine[]) => ({
    top: Math.min(...lines.map((line) => line.baseline - line.fontSize)),
    bottom: Math.max(...lines.map((line) => line.baseline)),
  });

  const left = bounds(split.left);
  const right = bounds(split.right);

  // Two intervals overlap from the later top to the earlier bottom. Require
  // more than half of the shorter column to overlap, so sequential indented
  // sections are not mistaken for side-by-side columns.
  const overlapTop = Math.max(left.top, right.top);
  const overlapBottom = Math.min(left.bottom, right.bottom);
  const overlapHeight = overlapBottom - overlapTop;
  const shorterColumnHeight = Math.min(
    left.bottom - left.top,
    right.bottom - right.top,
  );

  return overlapHeight > shorterColumnHeight / 2;
}

/** Find a repeated vertical gutter, tolerating a few full-width headings. */
function findColumnSplit(lines: LayoutLine[]): ColumnSplit | undefined {
  const bodySize = median(lines.map((line) => line.fontSize));
  const gutterWidth = Math.max(
    MIN_COLUMN_GAP,
    bodySize * COLUMN_GAP_FONT_RATIO,
  );

  // Candidate gutters end at an observed left edge. Whole-point rounding
  // avoids testing effectively identical edges caused by tiny font offsets.
  const leftEdges = [...new Set(lines.map((line) => Math.round(line.left)))];
  leftEdges.sort((a, b) => a - b);

  // Sample evenly when there are many edges, keeping search work bounded.
  const candidateStep = Math.max(
    1,
    Math.ceil(leftEdges.length / MAX_COLUMN_CANDIDATES),
  );
  const spanningAllowance = Math.max(
    MIN_SPANNING_ALLOWANCE,
    lines.length * MAX_SPANNING_RATIO,
  );

  let best: ColumnSplit | undefined;
  let bestScore = 0;

  for (let index = 0; index < leftEdges.length; index += candidateStep) {
    const gutterCenter = leftEdges[index] - gutterWidth / 2;
    const split = splitAt(lines, gutterCenter, gutterWidth);

    const tooFewLines =
      Math.min(split.left.length, split.right.length) < MIN_COLUMN_LINES;
    const tooManySpanning = split.spanning.length > spanningAllowance;

    if (tooFewLines || tooManySpanning || !columnsOverlap(split)) continue;

    const dateLabels = split.right.filter((line) => isDateLabel(line.text));
    const isDateRail = dateLabels.length > split.right.length / 2;

    if (isDateRail) continue;

    // Prefer cuts that explain many lines without crossing text. A few
    // full-width headings are allowed, but each reduces confidence in a cut.
    const score =
      split.left.length +
      split.right.length -
      split.spanning.length * SPANNING_LINE_PENALTY;

    if (score > bestScore) {
      best = split;
      bestScore = score;
    }
  }

  return best;
}

function byReadingLine(a: LayoutLine, b: LayoutLine): number {
  // Read down the region, breaking same-baseline ties from left to right.
  return a.baseline - b.baseline || a.left - b.left;
}

/** Read columns independently, with full-width lines between vertical bands. */
function readingRegions(
  lines: LayoutLine[],
  warnings: string[],
  depth = 0,
): LayoutLine[][] {
  if (depth >= MAX_LAYOUT_DEPTH) {
    warnings.push('reading_order_uncertain');

    return [[...lines].sort(byReadingLine)];
  }

  const split = findColumnSplit(lines);

  if (!split) return [[...lines].sort(byReadingLine)];

  const columns = [split.left, split.right].map((column) =>
    column.sort(byReadingLine),
  );
  const dividers = split.spanning.sort(byReadingLine);

  const regions: LayoutLine[][] = [];

  // A full-width heading divides the page into vertical bands. Within each
  // band, finish the left column before reading the right column. The final
  // undefined divider drains any remaining content below the last heading.
  for (const divider of [...dividers, undefined]) {
    for (const column of columns) {
      const band: LayoutLine[] = [];

      while (
        column.length &&
        (!divider || column[0].baseline < divider.baseline)
      ) {
        const line = column.shift();

        if (line) band.push(line);
      }

      if (band.length) {
        // A column can itself contain smaller side-by-side regions.
        regions.push(...readingRegions(band, warnings, depth + 1));
      }
    }

    if (divider) regions.push([divider]);
  }

  return regions;
}

// ---------------------------------------------------------------------------
// Ordered regions -> text lines -> paragraph/heading blocks
// ---------------------------------------------------------------------------

/** Reattach same-row pieces, including right-aligned dates, within a region. */
function joinLineSegments(lines: LayoutLine[]): LayoutLine[] {
  const joined: LayoutLine[] = [];

  for (const line of lines) {
    const previous = joined[joined.length - 1];

    // Segments from one row share its exact baseline. A second tolerance
    // check would undo row separation for close headings and subtitles.
    if (previous && line.baseline === previous.baseline) {
      previous.text += ` ${line.text}`;
      previous.left = Math.min(previous.left, line.left);
      previous.right = Math.max(previous.right, line.right);
    } else {
      joined.push({ ...line });
    }
  }

  return joined;
}

function isHeading(line: LayoutLine, bodySize: number): boolean {
  const isUppercase =
    line.text.length <= MAX_HEADING_CHARS &&
    /[A-Z]/.test(line.text) &&
    line.text === line.text.toUpperCase();
  const isLargerText = line.fontSize >= bodySize * HEADING_SIZE_RATIO;

  return isUppercase || isLargerText;
}

function isWrappedLine(
  previous: LayoutLine,
  line: LayoutLine,
  regionRight: number,
): boolean {
  const referenceSize = Math.max(previous.fontSize, line.fontSize);
  const similarFontSize =
    Math.abs(previous.fontSize - line.fontSize) <=
    referenceSize * WRAP_FONT_SIZE_TOLERANCE;

  // Normal continuations align with the previous line; bullet continuations
  // may instead use a small hanging indent after the bullet marker.
  const indentation = line.left - previous.left;
  const alignedLeftEdges =
    Math.abs(indentation) <= referenceSize * WRAP_INDENT_TOLERANCE;
  const hasHangingIndent =
    BULLET_PATTERN.test(previous.text) &&
    indentation >= 0 &&
    indentation <= referenceSize * MAX_HANGING_INDENT_RATIO;

  // Very close baselines are likely glyph offsets, while a large gap usually
  // starts another paragraph. Express spacing relative to the text size.
  const verticalGap = line.baseline - previous.baseline;
  const normalLineSpacing =
    verticalGap > referenceSize * MIN_WRAP_LINE_HEIGHT &&
    verticalGap <= referenceSize * MAX_WRAP_LINE_HEIGHT;

  // Merge prose that plausibly reached the available line width. Short field
  // values, completed sentences, dates and new bullets remain separate blocks.
  const isProse = previous.text.split(/\s+/).length >= MIN_WRAP_WORDS;
  const fillsLine =
    previous.text.length >= MIN_WRAP_TEXT_CHARS ||
    previous.right >= regionRight - referenceSize * WRAP_RIGHT_MARGIN_RATIO;
  const endsSentence = /[.!?:;]$/.test(previous.text);
  const startsNewBullet = BULLET_PATTERN.test(line.text);
  const containsDateLabel =
    isDateLabel(previous.text) || isDateLabel(line.text);

  return (
    similarFontSize &&
    (alignedLeftEdges || hasHangingIndent) &&
    normalLineSpacing &&
    isProse &&
    fillsLine &&
    !endsSentence &&
    !startsNewBullet &&
    !containsDateLabel
  );
}

function regionBlocks(
  region: LayoutLine[],
  pageNumber: number,
  bodySize: number,
): TextBlock[] {
  const regionRight = Math.max(...region.map((line) => line.right));

  const blocks: TextBlock[] = [];
  let previous: LayoutLine | undefined;

  for (const line of joinLineSegments(region)) {
    const heading = isHeading(line, bodySize);
    const block = blocks[blocks.length - 1];

    if (
      previous &&
      block?.kind === 'paragraph' &&
      !heading &&
      isWrappedLine(previous, line, regionRight)
    ) {
      block.text += ` ${line.text}`;
    } else {
      blocks.push({
        text: line.text,
        kind: heading ? 'heading' : 'paragraph',
        page: pageNumber,
      });
    }

    previous = line;
  }

  return blocks;
}

function appendPageBlocks(
  page: PdfPage,
  content: PdfTextContent,
  pageNumber: number,
  blocks: TextBlock[],
  warnings: string[],
  signal?: AbortSignal,
): void {
  check(signal);

  if (content.items.length > MAX_PAGE_TEXT_ITEMS) {
    throw new ExtractionError('RESOURCE_LIMIT');
  }

  const items = content.items.filter(
    (item): item is PdfTextItem => 'str' in item && !!item.str.trim(),
  );

  const fragments = positionFragments(page, items, warnings);
  const rows = collectRows(fragments);
  const lines = rows.flatMap((row) => rowSegments(row, warnings));

  const bodySize = median(fragments.map((fragment) => fragment.fontSize));
  const regions = readingRegions(lines, warnings);

  for (const region of regions) {
    check(signal);

    // Retain one extra block as a truncation sentinel. The shared normalizer
    // removes it, caps the result, and marks the document as partial.
    const remaining = MAX_BLOCKS + 1 - blocks.length;
    const reconstructed = regionBlocks(region, pageNumber, bodySize);

    blocks.push(...reconstructed.slice(0, remaining));

    if (blocks.length > MAX_BLOCKS) break;
  }
}

// ---------------------------------------------------------------------------
// PDF.js lifecycle and the extraction error boundary
// ---------------------------------------------------------------------------

async function extractPage(
  pdf: PdfDocument,
  pageNumber: number,
  blocks: TextBlock[],
  warnings: string[],
  signal?: AbortSignal,
): Promise<void> {
  const page = await pdf.getPage(pageNumber);

  // This is resource cleanup, not error recovery. Release page resources even
  // when reading, cancellation, or reconstruction fails; the error propagates
  // to extractPdf, which is the single error-translation boundary.
  try {
    const content = await page.getTextContent();

    appendPageBlocks(page, content, pageNumber, blocks, warnings, signal);
  } finally {
    page.cleanup();
  }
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

/** Extract bounded text in spatial reading order, preserving page attribution. */
export async function extractPdf(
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

      await extractPage(pdf, pageNumber, blocks, warnings, signal);

      if (blocks.length > MAX_BLOCKS) {
        warnings.push('truncated');
        break;
      }
    }

    return normalise(
      'pdfjs',
      blocks,
      warnings,
      pdf.numPages,
      PDF_ADAPTER_VERSION,
    );
  } catch (error) {
    throw toPdfExtractionError(error, signal);
  } finally {
    signal?.removeEventListener('abort', abort);

    // Cancellation may already have destroyed the worker. Cleanup failure
    // must not replace a successful extraction or the original failure.
    await task.destroy().catch(() => {});
  }
}
