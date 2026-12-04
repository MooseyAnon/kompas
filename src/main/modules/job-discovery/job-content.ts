import {
  parse,
  parseFragment,
  type DefaultTreeAdapterTypes as Tree,
} from 'parse5';
import { WEB_LIMITS, type PageReadResult } from '../../../shared/contracts';

type Node = Tree.Node;
type Element = Tree.Element;
type ContentErrorCode = 'JOB_CONTENT_UNAVAILABLE' | 'JOB_CONTENT_INCOMPLETE';

export class JobContentError extends Error {
  constructor(readonly code: ContentErrorCode) {
    super(code);
  }
}

const MAX_NODES = 100_000;
const MAX_DEPTH = 128;
const MAX_JSON_POSTINGS = 100;
const EXCLUDED_TAGS = new Set(['script', 'style', 'noscript', 'template']);
const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ul',
  'ol',
  'br',
  'tr',
  'td',
]);

const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim();

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function children(node: Node): Tree.ChildNode[] {
  return 'childNodes' in node ? node.childNodes : [];
}

function attribute(node: Element, name: string): string {
  return node.attrs.find((attr) => attr.name === name)?.value ?? '';
}

/** Iterative, bounded DOM walk; a budget breach never yields partial evidence. */
function walk(
  root: Node,
  visit: (node: Node) => boolean | void,
  leave?: (node: Node) => void,
): void {
  const stack = [{ node: root, depth: 0, exiting: false }];
  let visited = 0;

  while (stack.length) {
    const { node, depth, exiting } = stack.pop()!;

    if (exiting) {
      leave?.(node);
      continue;
    }

    if (++visited > MAX_NODES || depth > MAX_DEPTH) {
      throw new JobContentError('JOB_CONTENT_INCOMPLETE');
    }

    if (visit(node) === false) continue;

    if (leave) stack.push({ node, depth, exiting: true });

    for (const child of children(node).toReversed()) {
      stack.push({ node: child, depth: depth + 1, exiting: false });
    }
  }
}

function readableText(root: Node): string {
  const parts: string[] = [];
  const separateBlock = (node: Node) => {
    if (isElement(node) && BLOCK_TAGS.has(node.tagName)) parts.push('\n');
  };

  walk(
    root,
    (node) => {
      if (isElement(node) && EXCLUDED_TAGS.has(node.tagName)) return false;

      separateBlock(node);

      if (node.nodeName === '#text' && 'value' in node) parts.push(node.value);
    },
    separateBlock,
  );

  return parts.join('').split('\n').map(normalize).filter(Boolean).join('\n');
}

/** Bounded passive HTML extraction, retaining paragraph and list boundaries. */
export function readableJobHtml(html: string): string {
  return readableText(parseFragment(html));
}

/** Decode one outer entity layer without interpreting its decoded markup. */
export function decodeHtmlEntities(encoded: string): string {
  const fragment = parseFragment(encoded.replace(/</g, '&lt;'));
  return fragment.childNodes
    .map((node) =>
      node.nodeName === '#text' ? (node as Tree.TextNode).value : '',
    )
    .join('');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function jsonPostings(scripts: Element[]): Record<string, unknown>[] {
  const postings: Record<string, unknown>[] = [];

  for (const script of scripts) {
    const raw = children(script)
      .flatMap((node) => ('value' in node ? [node.value] : []))
      .join('');
    const parsed: unknown = JSON.parse(raw);
    const pending: unknown[] = [parsed];
    let visited = 0;

    while (pending.length) {
      if (++visited > MAX_NODES) {
        throw new JobContentError('JOB_CONTENT_INCOMPLETE');
      }

      const value = pending.pop();

      if (Array.isArray(value)) {
        for (const item of value) pending.push(item);
      }

      if (!isRecord(value)) continue;

      const types = Array.isArray(value['@type'])
        ? value['@type']
        : [value['@type']];

      if (
        types.some(
          (type) =>
            type === 'JobPosting' || type === 'https://schema.org/JobPosting',
        )
      ) {
        postings.push(value);
      }

      if (postings.length > MAX_JSON_POSTINGS) {
        throw new JobContentError('JOB_CONTENT_INCOMPLETE');
      }

      if (value['@graph']) pending.push(value['@graph']);
    }
  }

  return postings;
}

function structuredSource(page: PageReadResult): string | null {
  const scripts: Element[] = [];

  walk(parse(page.html), (node) => {
    if (
      isElement(node) &&
      node.tagName === 'script' &&
      attribute(node, 'type').toLowerCase() === 'application/ld+json'
    ) {
      scripts.push(node);
    }
  });

  const matching = jsonPostings(scripts).filter((posting) => {
    if (typeof posting.title !== 'string' || !posting.title.trim()) {
      return false;
    }

    const titleMatches = normalize(page.title)
      .toLowerCase()
      .includes(normalize(posting.title).toLowerCase());
    const urlMatches =
      typeof posting.url === 'string' &&
      posting.url.replace(/\/$/, '') === page.url.replace(/\/$/, '');

    return titleMatches || urlMatches;
  });

  if (matching.length !== 1) return null;

  const posting = matching[0];

  if (typeof posting.description !== 'string') return null;

  const description = readableText(parseFragment(posting.description));
  const visibleText = normalize(page.text);

  // JSON-LD can be stale or describe another role. Require the entire
  // description to be present in the captured visible text.
  if (!description || !visibleText.includes(normalize(description))) {
    return null;
  }

  const employer = isRecord(posting.hiringOrganization)
    ? posting.hiringOrganization.name
    : null;
  const identity = [posting.title, employer].filter(
    (value): value is string =>
      typeof value === 'string' && visibleText.includes(normalize(value)),
  );
  const content = [page.title.trim(), ...identity, description]
    .filter(Boolean)
    .join('\n');

  // Without semantic filtering, completeness is only certain when the
  // structured representation covers all captured visible text in order.
  // Extra navigation is preferable to losing a separate job section.
  return normalize(content).includes(visibleText) ? content : null;
}

/** Prefer verified, complete JSON-LD; otherwise preserve captured visible text. */
export function selectJobContent(page: PageReadResult): string {
  if (
    page.truncated.html ||
    page.truncated.text ||
    page.html.length > WEB_LIMITS.maxHtmlBytes ||
    page.text.length > WEB_LIMITS.maxTextChars
  ) {
    throw new JobContentError('JOB_CONTENT_INCOMPLETE');
  }

  const visibleText = page.text.trim();

  if (!visibleText) {
    throw new JobContentError('JOB_CONTENT_UNAVAILABLE');
  }

  try {
    const structured = structuredSource(page);

    if (structured) return structured;
  } catch {
    // HTML and JSON-LD are optional optimisations. Their parsing or traversal
    // failures must not discard a complete, usable visible-text capture.
  }

  return [page.title.trim(), visibleText].filter(Boolean).join('\n');
}
