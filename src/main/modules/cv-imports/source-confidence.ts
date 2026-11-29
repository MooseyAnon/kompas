const MIN_WINDOW_LENGTH_RATIO = 0.75;
const MAX_WINDOW_LENGTH_RATIO = 1.25;

const SOURCE_LABEL_PATTERN =
  /\[(?:page\s+\d+|paragraph\s+\d+|line|paragraph|heading)\]/g;

// Preserve technology names such as Node.js, C# and C++ as distinct tokens.
const TOKEN_PATTERN = /[\p{L}\p{N}]+(?:[.][\p{L}\p{N}]+)*[+#]*/gu;

function tokenize(text: string): string[] {
  const normalizedText = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(SOURCE_LABEL_PATTERN, ' ');

  return normalizedText.match(TOKEN_PATTERN) ?? [];
}

function countTokens(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>();

  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  return counts;
}

/** Slide one window size over the source, updating multiset overlap in place. */
function bestWindowScore(
  sourceTokens: string[],
  evidenceCounts: Map<string, number>,
  evidenceLength: number,
  windowLength: number,
): number {
  const windowCounts = new Map<string, number>();
  let overlapCount = 0;

  const addToken = (token: string): void => {
    const currentCount = windowCounts.get(token) ?? 0;
    const expectedCount = evidenceCounts.get(token) ?? 0;

    if (currentCount < expectedCount) overlapCount++;

    windowCounts.set(token, currentCount + 1);
  };

  const removeToken = (token: string): void => {
    const currentCount = windowCounts.get(token) ?? 0;
    const expectedCount = evidenceCounts.get(token) ?? 0;

    if (currentCount <= expectedCount) overlapCount--;

    windowCounts.set(token, currentCount - 1);
  };

  for (let index = 0; index < windowLength; index++) {
    addToken(sourceTokens[index]);
  }

  const diceDenominator = evidenceLength + windowLength;
  let bestScore = (2 * overlapCount) / diceDenominator;

  for (let end = windowLength; end < sourceTokens.length; end++) {
    if (bestScore === 1) return 1;

    removeToken(sourceTokens[end - windowLength]);
    addToken(sourceTokens[end]);

    const score = (2 * overlapCount) / diceDenominator;
    bestScore = Math.max(bestScore, score);
  }

  return bestScore;
}

/**
 * Best multiset token-Dice match in source windows 75–125% of the quote's length.
 * This measures lexical source support, NOT the correctness of an inference.
 * Adjacent blocks can match, but words scattered throughout a CV cannot combine
 * into a high score. Repeated words count only as often as they occur in both.
 */
export function sourceConfidence(evidence: string, source: string): number {
  const evidenceTokens = tokenize(evidence);
  const sourceTokens = tokenize(source);

  if (!evidenceTokens.length || !sourceTokens.length) return 0;

  const evidenceCounts = countTokens(evidenceTokens);

  // A shorter source is still scored in full rather than discarded.
  const minimumWindowLength = Math.min(
    sourceTokens.length,
    Math.max(1, Math.ceil(evidenceTokens.length * MIN_WINDOW_LENGTH_RATIO)),
  );
  const maximumWindowLength = Math.min(
    sourceTokens.length,
    Math.floor(evidenceTokens.length * MAX_WINDOW_LENGTH_RATIO),
  );

  let bestScore = 0;

  for (
    let windowLength = minimumWindowLength;
    windowLength <= maximumWindowLength;
    windowLength++
  ) {
    const score = bestWindowScore(
      sourceTokens,
      evidenceCounts,
      evidenceTokens.length,
      windowLength,
    );

    bestScore = Math.max(bestScore, score);

    if (bestScore === 1) return 1;
  }

  return bestScore;
}
