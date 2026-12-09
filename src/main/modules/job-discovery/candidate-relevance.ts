type SearchTitleInputs = {
  targetRoles?: readonly string[] | null;
  keywords?: readonly string[] | null;
};

const EXACT_TITLE_BONUS = 10;
const TITLE_TOKEN_WEIGHT = 2;
const KEYWORD_TOKEN_WEIGHT = 3;

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
]);

const SENIORITY_MODIFIERS = new Set([
  'junior',
  'jr',
  'senior',
  'sr',
  'lead',
  'principal',
  'staff',
  'entry',
  'level',
  'mid',
  'intern',
  'internship',
  'placement',
  'graduate',
]);

function normalizeTokens(values: readonly string[] = []): Set<string> {
  const tokens =
    values
      .join(' ')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];

  return new Set(
    tokens.filter(
      (token) => !STOP_WORDS.has(token) && !SENIORITY_MODIFIERS.has(token),
    ),
  );
}

/**
 * Ranks backlog titles without deciding eligibility. Missing metadata scores
 * zero; exact title matches receive a bonus in addition to token weights.
 */
export function scoreCandidateRelevance(
  title: string | null | undefined,
  search: SearchTitleInputs,
): number {
  if (!title?.trim()) return 0;

  const weights = new Map<string, number>();

  for (const token of normalizeTokens(search.targetRoles ?? [])) {
    weights.set(token, TITLE_TOKEN_WEIGHT);
  }

  // Keywords overwrite title weights, counting each token at its highest weight.
  for (const token of normalizeTokens(search.keywords ?? [])) {
    weights.set(token, KEYWORD_TOKEN_WEIGHT);
  }

  const normalizedTitle = title.trim().toLowerCase();
  const exactTitleMatch = search.targetRoles?.some(
    (role) => role.trim().toLowerCase() === normalizedTitle,
  );
  let score = exactTitleMatch ? EXACT_TITLE_BONUS : 0;

  for (const [token, weight] of weights) {
    if (normalizedTitle.includes(token)) score += weight;
  }

  return score;
}
