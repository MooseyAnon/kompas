import type {
  PageReadResult,
  StructuredBlock,
} from '../../../shared/contracts';

export type PostingAvailability = 'available' | 'unavailable' | 'unknown';

const OPENING_TEXT_LIMIT = 1200;
const HTTP_GONE = 410;

const POSTING =
  '(?:job(?: posting| listing)?|posting|listing|position|role|vacancy)';
const CLOSED_POSTING_PATTERNS = [
  new RegExp(`\\bthis ${POSTING} (?:has |is )?(?:now )?expired\\b`),
  new RegExp(`\\bthis ${POSTING} is (?:now )?closed\\b`),
  new RegExp(`\\bthis ${POSTING} (?:has been|was) removed\\b`),
  new RegExp(`\\bthis ${POSTING} has been filled\\b`),
  new RegExp(`\\bthis ${POSTING} is no longer available\\b`),
  new RegExp(`\\bapplications for this ${POSTING} are (?:now )?closed\\b`),
  new RegExp(`\\bthis ${POSTING} is no longer accepting applications\\b`),
  new RegExp(
    `\\bwe are no longer accepting applications for this ${POSTING}\\b`,
  ),
  /\bthe job you are trying to view has expired\b/,
];

function normalizedText(text: string): string {
  return text.replace(/\s+/gu, ' ').trim().toLowerCase();
}

function hasClosurePhrase(text: string): boolean {
  return CLOSED_POSTING_PATTERNS.some((pattern) => pattern.test(text));
}

function blockText(block: StructuredBlock): string {
  if (block.type === 'list') {
    return block.items.map((item) => item.text).join(' ');
  }

  if (block.type === 'table') return block.rows.flat().join(' ');

  return block.text;
}

function hasOpeningClosure(page: PageReadResult): boolean {
  const blocks = page.structured?.content.blocks;

  if (!blocks?.length) {
    const opening = normalizedText(page.text).slice(0, OPENING_TEXT_LIMIT);
    return hasClosurePhrase(opening);
  }

  let remaining = OPENING_TEXT_LIMIT;

  for (const block of blocks) {
    const text = normalizedText(blockText(block)).slice(0, remaining);
    const readable = block.type === 'heading' || block.type === 'paragraph';

    if (readable && hasClosurePhrase(text)) return true;

    // Related-job lists and links are not evidence, but still consume space.
    // Otherwise a late heading could be mistaken for the posting's header.
    remaining -= text.length + 1;
    if (remaining <= 0) break;
  }

  return false;
}

/** Only explicit closure evidence rejects a posting; silence is inconclusive. */
export function postingAvailability(page: PageReadResult): PostingAvailability {
  if (page.status === HTTP_GONE) return 'unavailable';

  if (hasClosurePhrase(normalizedText(page.title)) || hasOpeningClosure(page)) {
    return 'unavailable';
  }

  return 'unknown';
}
