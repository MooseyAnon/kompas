import {
  showsRequirement,
  type CvContent,
  type CvEntry,
} from '../../../shared/contracts';
import { gatesIn, mentionsGate } from './claims';
import { headingOf, registerFromCv, type EvidenceRegister } from './evidence';
import { gapsFor } from './gaps';
import {
  formatFromAdvert,
  type CvReview,
  type KitCoverage,
} from './kit-output';
import { tailorByRules, type CvBudget, type RoleBrief } from './tailor';

/**
 * A tailored CV before it is fitted to its pages: the content, the
 * evidence behind every written line, and the review (coverage, questions,
 * status, format) that goes with it.
 */
export interface TailoredDraft {
  content: CvContent;
  register: EvidenceRegister;
  /** Each written line (bullet or summary) and the evidence IDs it cites. */
  citations: Map<string, string[]>;
  review: CvReview;
  usedModel: boolean;
}

/** At most this many criteria in a review. */
export const MAX_CRITERIA = 8;
/** The kit's cap on follow-up questions. */
export const MAX_QUESTIONS = 3;

/** The register line for an entry's heading. */
export function headingEvidence(register: EvidenceRegister, entry: CvEntry) {
  const heading = headingOf(entry);
  return register.items.find(
    (item) => item.role === 'heading' && item.quote === heading,
  );
}

/**
 * Citations for lines kept exactly as the candidate wrote them: each
 * bullet cites its own register line.
 */
export function ownCitations(
  register: EvidenceRegister,
  entries: CvEntry[],
): Map<string, string[]> {
  const citations = new Map<string, string[]>();

  for (const entry of entries) {
    const entryIndex = headingEvidence(register, entry)?.entryIndex ?? null;
    for (const bullet of entry.bullets) {
      const own = register.items.find(
        (item) =>
          item.role === 'detail' &&
          item.entryIndex === entryIndex &&
          item.quote === bullet,
      );
      if (own) citations.set(bullet, [own.id]);
    }
  }
  return citations;
}

/**
 * The advert's eligibility gates as required criteria. They stay
 * unverified until the candidate answers; a CV never asserts them.
 */
export function gateCoverage(advert: string): KitCoverage[] {
  return gatesIn(advert).map((sentence) => ({
    criterion: sentence,
    priority: 'required',
    status: 'unverified',
    evidence_ids: [],
  }));
}

/** Needs confirmation while a required gate has no direct evidence. */
export function statusFor(coverage: KitCoverage[]): CvReview['status'] {
  const openGate = coverage.some(
    (item) =>
      item.priority === 'required' &&
      mentionsGate(item.criterion) &&
      item.status !== 'direct',
  );
  return openGate ? 'needs_confirmation' : 'ready';
}

/** What a gate or a missing requirement should ask the candidate. */
function questionsFor(gates: KitCoverage[], gaps: string[]): string[] {
  return [
    ...gates.map(
      (gate) => `Can you confirm this for the employer: ${gate.criterion}`,
    ),
    ...gaps.map(
      (gap) => `Do you have experience with ${gap}? Tell me where you used it.`,
    ),
  ].slice(0, MAX_QUESTIONS);
}

/**
 * Coverage by Kompas's own matching: a requirement is direct when a line
 * of the candidate's experience (or a confirmed answer) names it, and
 * unverified otherwise. It never guesses transferable evidence or gaps.
 */
function rulesCoverage(
  register: EvidenceRegister,
  role: RoleBrief,
): KitCoverage[] {
  const lines = register.items.filter(
    (item) => item.role === 'detail' || item.role === 'answer',
  );
  const criteria = [
    ...role.requiredSkills.map((text) => ({
      text,
      priority: 'required' as const,
    })),
    ...role.preferredSkills.map((text) => ({
      text,
      priority: 'preferred' as const,
    })),
  ].slice(0, MAX_CRITERIA);

  return criteria.map(({ text, priority }) => {
    const ids = lines
      .filter((item) => showsRequirement(item.quote.toLowerCase(), text))
      .map((item) => item.id);
    return {
      criterion: text,
      priority,
      status: ids.length ? 'direct' : 'unverified',
      evidence_ids: ids,
    };
  });
}

/**
 * Kompas's own grounded draft, used without a local model and as the
 * fallback: the rules writer picks and orders the candidate's lines as
 * written, so every bullet is its own evidence.
 */
export function rulesDraft(
  base: CvContent,
  role: RoleBrief,
  budget: CvBudget,
): TailoredDraft {
  const register = registerFromCv(base);
  const content = tailorByRules(base, role, budget);
  const advert = role.advert ?? '';
  const gates = gateCoverage(advert);
  const coverage = [...gates, ...rulesCoverage(register, role)];

  return {
    content,
    register,
    citations: ownCitations(register, content.entries),
    review: {
      status: statusFor(coverage),
      coverage,
      questions: questionsFor(gates, gapsFor(base, role)),
      format: formatFromAdvert(advert),
    },
    usedModel: false,
  };
}
