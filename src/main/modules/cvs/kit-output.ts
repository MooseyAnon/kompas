import { z } from 'zod';
import type { CvContent, CvEntry } from '../../../shared/contracts';
import { headingOf, skillsLineOf, type EvidenceRegister } from './evidence';

/**
 * The CV Generator Kit's output contract (`cv-tailoring-output.schema.json`
 * in `test/fixtures/cv-kit/`), mirrored in zod, plus how Kompas builds it
 * for a tailored CV and checks it: every quote exact, every factual line
 * mapped to the evidence behind it.
 */

const evidenceId = z.string().regex(/^E[1-9][0-9]*$/);
const evidenceIds = z
  .array(evidenceId)
  .refine((ids) => new Set(ids).size === ids.length, 'IDs must be unique');

const kitEvidenceSchema = z.strictObject({
  id: evidenceId,
  source: z.enum(['candidate_cv', 'verified_answers']),
  quote: z.string().min(1),
});

const kitClaimSchema = z.strictObject({
  cv_line: z.string().min(1),
  evidence_ids: evidenceIds.refine((ids) => ids.length > 0, 'cites nothing'),
});

export const COVERAGE_STATUSES = [
  'direct',
  'transferable',
  'gap',
  'unverified',
] as const;

const kitCoverageSchema = z.strictObject({
  criterion: z.string().min(1),
  priority: z.enum(['required', 'preferred', 'unspecified']),
  status: z.enum(COVERAGE_STATUSES),
  evidence_ids: evidenceIds,
});

const kitFormatSchema = z.strictObject({
  market: z.enum(['UK', 'US', 'unspecified']),
  page_size: z.enum(['A4', 'Letter']).nullable(),
  max_pages: z.number().int().min(1).nullable(),
  file_type: z
    .string()
    .regex(/^[a-z0-9]+$/)
    .nullable(),
  layout: z.enum(['single_column', 'employer_template']),
});

export const kitOutputSchema = z
  .strictObject({
    status: z.enum(['ready', 'needs_confirmation', 'insufficient_input']),
    cv_markdown: z.string().min(1).nullable(),
    evidence: z.array(kitEvidenceSchema),
    claim_map: z.array(kitClaimSchema),
    coverage: z.array(kitCoverageSchema),
    questions: z.array(z.string().min(1)).max(3),
    format: kitFormatSchema,
  })
  .superRefine((output, context) => {
    const insufficient = output.status === 'insufficient_input';
    const issue = (message: string) =>
      context.addIssue({ code: 'custom', message });

    if (insufficient && output.cv_markdown !== null)
      issue('insufficient input must have no CV');
    if (insufficient && output.claim_map.length)
      issue('insufficient input must have no claims');
    if (insufficient && !output.questions.length)
      issue('insufficient input must ask for what is missing');
    if (!insufficient && output.cv_markdown === null)
      issue('a draft must have a CV');
  });

export type KitOutput = z.infer<typeof kitOutputSchema>;
export type KitCoverage = KitOutput['coverage'][number];
export type KitFormat = KitOutput['format'];

// ---- Employer format instructions ---------------------------------------

const PAGE_COUNTS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  '1': 1,
  '2': 2,
  '3': 3,
};
// The two patterns below stay on one line each: splitting a regular
// expression for line length would make it harder to read and check.
const PAGE_CAP =
  /\b(?:(one|two|three|[1-3])[- ]page|(?:at most|maximum of|no more than|up to) (one|two|three|[1-3]) pages?)\b/i;
const FILE_TYPE = /\b(pdf|docx)\b/i;
/** "Use our provided application CV template", not "on the form". */
const EMPLOYER_TEMPLATE =
  /\b(?:use|complete|fill in|submit) (?:our|the) (?:provided |supplied )?(?:application |cv )*(?:template|form)\b/i;

/**
 * The employer's document instructions, read from the advert: a page cap,
 * a file type and whether they want their own template or form. Kompas
 * reads these itself rather than asking the model, so they can't be
 * invented. UK and A4 are the default market for now.
 */
export function formatFromAdvert(advert: string): KitFormat {
  const cap = PAGE_CAP.exec(advert);
  const count = cap ? (cap[1] ?? cap[2]).toLowerCase() : null;
  const fileType = FILE_TYPE.exec(advert)?.[1].toLowerCase() ?? null;

  return {
    market: 'UK',
    page_size: 'A4',
    max_pages: count ? PAGE_COUNTS[count] : null,
    file_type: fileType,
    layout: EMPLOYER_TEMPLATE.test(advert)
      ? 'employer_template'
      : 'single_column',
  };
}

// ---- Building the output for a Kompas CV --------------------------------

/** What the writer decided, besides the CV itself. */
export interface CvReview {
  status: KitOutput['status'];
  coverage: KitCoverage[];
  questions: string[];
  format: KitFormat;
}

const SECTIONS: [string, CvEntry['kind'][]][] = [
  ['Experience', ['work']],
  ['Projects', ['project', 'other']],
  ['Education', ['education']],
];

type Claim = { line: string; ids: string[] };

/**
 * The tailored CV in the kit's shape. `citations` maps each written line
 * (bullet or summary) to the evidence it cites; everything else (name,
 * contact, headings, skills) cites its own register line.
 */
export function kitOutputOf(
  cv: CvContent,
  register: EvidenceRegister,
  citations: Map<string, string[]>,
  review: CvReview,
): KitOutput {
  const idsOf = (role: string, quote?: string) =>
    register.items
      .filter((item) => item.role === role && (!quote || item.quote === quote))
      .map((item) => item.id);

  const claims: Claim[] = [];
  const markdown: string[] = [];
  const write = (line: string, ids: string[] | null) => {
    markdown.push(line);
    if (ids) claims.push({ line, ids: [...new Set(ids)] });
  };

  write(`# ${cv.name}`, idsOf('name'));
  const contact = [cv.location, cv.email, cv.phone].filter(Boolean);
  if (contact.length) write(contact.join(' | '), idsOf('contact'));
  if (cv.headline) write(cv.headline, idsOf('headline', cv.headline));
  if (cv.summary)
    write(cv.summary, citations.get(cv.summary) ?? idsOf('summary'));

  for (const [title, kinds] of SECTIONS) {
    const entries = cv.entries.filter((entry) => kinds.includes(entry.kind));
    if (!entries.length) continue;
    write(`## ${title}`, null);
    for (const entry of entries) {
      const heading = headingOf(entry);
      write(`### ${heading}`, idsOf('heading', heading));
      for (const bullet of entry.bullets)
        write(`- ${bullet}`, citations.get(bullet) ?? []);
    }
  }

  if (cv.skills.length) {
    write('## Skills', null);
    write(skillsLineOf(cv.skills), idsOf('skills'));
  }

  const mapped = claims.filter((claim) => claim.ids.length);
  const cited = new Set([
    ...mapped.flatMap((claim) => claim.ids),
    ...review.coverage.flatMap((item) => item.evidence_ids),
  ]);

  return {
    status: review.status,
    cv_markdown: markdown.join('\n'),
    evidence: register.items
      .filter((item) => cited.has(item.id))
      .map(({ id, source, quote }) => ({ id, source, quote })),
    claim_map: mapped.map((claim) => ({
      cv_line: claim.line,
      evidence_ids: claim.ids,
    })),
    coverage: review.coverage,
    questions: review.questions,
    format: review.format,
  };
}

// ---- Validation ----------------------------------------------------------

/** Where quotes must come from: the candidate's CV and confirmed answers. */
export interface KitSources {
  cvText: string | null;
  answers: string[];
}

/**
 * Everything wrong with a kit output: its shape, any quote that isn't
 * exactly in the sources, unknown evidence IDs, and factual CV lines that
 * the claim map doesn't account for. Empty when it passes.
 */
export function kitOutputProblems(raw: unknown, sources: KitSources): string[] {
  const parsed = kitOutputSchema.safeParse(raw);
  if (!parsed.success)
    return parsed.error.issues.map(
      (issue) => `${issue.path.join('.') || 'output'}: ${issue.message}`,
    );

  const output = parsed.data;
  return [
    ...quoteProblems(output, sources),
    ...referenceProblems(output),
    ...claimMapProblems(output),
  ];
}

function quoteProblems(output: KitOutput, sources: KitSources): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();

  for (const item of output.evidence) {
    if (seen.has(item.id)) problems.push(`${item.id} is listed twice`);
    seen.add(item.id);

    const exact =
      item.source === 'candidate_cv'
        ? Boolean(sources.cvText?.includes(item.quote))
        : sources.answers.some((answer) => answer.includes(item.quote));
    if (!exact) problems.push(`${item.id} is not an exact quote`);
  }
  return problems;
}

function referenceProblems(output: KitOutput): string[] {
  const known = new Set(output.evidence.map((item) => item.id));
  const cited = [
    ...output.claim_map.flatMap((claim) => claim.evidence_ids),
    ...output.coverage.flatMap((item) => item.evidence_ids),
  ];
  return [...new Set(cited)]
    .filter((id) => !known.has(id))
    .map((id) => `${id} is cited but not in the evidence`);
}

/** Every factual line is mapped, and every mapped line is in the CV. */
function claimMapProblems(output: KitOutput): string[] {
  const lines = (output.cv_markdown ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const factual = lines.filter((line) => !line.startsWith('## '));
  const mapped = new Set(output.claim_map.map((claim) => claim.cv_line));

  return [
    ...factual
      .filter((line) => !mapped.has(line))
      .map((line) => `"${line}" is not in the claim map`),
    ...[...mapped]
      .filter((line) => !lines.includes(line))
      .map((line) => `"${line}" is mapped but not in the CV`),
  ];
}
