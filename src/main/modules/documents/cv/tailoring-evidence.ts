import { z } from 'zod';
import { storyFieldsObject } from '../../../../shared/contracts/experience-stories';
import { experienceSchema } from '../../../../shared/contracts/identity';
import {
  jsonSchemaObjectSchema,
  type JsonSchemaObject,
} from '../../../../shared/contracts/inference';
import type { ExtractedJd } from '../../../../shared/contracts/job-discovery';

export const experienceEvidenceFields = experienceSchema.pick({
  category: true,
  organisation: true,
  roleTitle: true,
  startDate: true,
  endDate: true,
  description: true,
});

export const storyEvidenceFields = storyFieldsObject.extend({ id: z.string() });

interface TargetJob {
  title: string | null;
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  educationRequirements: string[];
}

export function projectJob(jd: ExtractedJd): TargetJob {
  const texts = (fields: ExtractedJd['responsibilities']): string[] =>
    fields.map(({ text }): string => text);

  return {
    title: jd.title?.text ?? null,
    responsibilities: texts(jd.responsibilities),
    requiredSkills: texts(jd.requiredSkills),
    preferredSkills: texts(jd.preferredSkills),
    educationRequirements: texts(jd.educationRequirements),
  };
}

export interface SelectionInput {
  experience: z.infer<typeof experienceEvidenceFields>;
  stories: z.infer<typeof storyEvidenceFields>[];
  skills: string[];
  jd: TargetJob;
}

const reason = z.string().min(1).max(240);
const storyId = z.string().min(1).max(80);
const competency = z.string().min(1).max(700);
const excerpt = z.string().min(1).max(360);

const selectedStories = z
  .array(
    z.strictObject({
      storyId,
      match: z.enum(['direct', 'transferable']),
      reason,
      matchedCompetencies: z.array(competency).min(1).max(3),
    }),
  )
  .max(3);

export const selectionOutput = z.strictObject({
  selectedStories,
  experienceEvidence: z
    .array(z.strictObject({ excerpt, reason }))
    .max(2)
    .optional(),
});

const reference = z.strictObject({
  kind: z.enum(['story', 'excerpt']),
  value: excerpt,
});

export const rewriteOutput = z.strictObject({
  bullets: z
    .array(
      z.strictObject({
        text: z.string().min(1).max(240),
        refs: z.array(reference).min(1).max(5),
      }),
    )
    .max(6),
});

export type Selection = z.infer<typeof selectionOutput>;
export type Rewrite = z.infer<typeof rewriteOutput>;

export interface RewriteInput extends Omit<SelectionInput, 'stories'> {
  selectedStories: {
    story: SelectionInput['stories'][number];
    selectionReason: string;
  }[];
  experienceEvidence: NonNullable<Selection['experienceEvidence']>;
}

function competencies({
  title: _title,
  ...fields
}: SelectionInput['jd']): Set<string> {
  return new Set(Object.values(fields).flat());
}

export function selectionSchema(input: SelectionInput): JsonSchemaObject {
  const ids = input.stories.map(({ id }): string => id);
  const choices = [...competencies(input.jd)];
  const { $schema: _dialect, ...wire } = z.toJSONSchema(selectionOutput, {
    override: ({ jsonSchema, zodSchema }): void => {
      delete jsonSchema.minItems;
      if (zodSchema === selectedStories && !ids.length) jsonSchema.maxItems = 0;

      const values =
        zodSchema === storyId ? ids : zodSchema === competency ? choices : [];
      if (values.length && values.length <= 64) jsonSchema.enum = values;
    },
  });
  return jsonSchemaObjectSchema.parse(wire);
}

const { $schema: _dialect, ...rewriteWire } = z.toJSONSchema(rewriteOutput, {
  override: ({ jsonSchema }): void => {
    delete jsonSchema.minItems;
  },
});
export const rewriteSchema = jsonSchemaObjectSchema.parse(rewriteWire);

function exactExcerpt(description: string, value: string): boolean {
  return Boolean(value.trim()) && description.includes(value);
}

export function validSelection(
  input: SelectionInput,
  value: Selection,
): boolean {
  const allowed = competencies(input.jd);
  const ids = new Set(input.stories.map(({ id }): string => id));

  for (const story of value.selectedStories) {
    if (!ids.delete(story.storyId) || !story.reason.trim()) return false;
    const matches = new Set(story.matchedCompetencies);
    if (matches.size !== story.matchedCompetencies.length) return false;
    if ([...matches].some((match): boolean => !allowed.has(match)))
      return false;
  }

  const seen = new Set<string>();
  for (const { excerpt, reason } of value.experienceEvidence ?? []) {
    if (seen.has(excerpt) || !reason.trim()) return false;
    if (!exactExcerpt(input.experience.description, excerpt)) return false;
    seen.add(excerpt);
  }

  return true;
}

export function toRewriteInput(
  input: SelectionInput,
  selection: Selection,
): RewriteInput {
  const { stories, ...source } = input;
  const selected = new Map(
    selection.selectedStories.map((pick): [string, string] => [
      pick.storyId,
      pick.reason,
    ]),
  );
  const byId = new Map(
    stories.map((story): [string, typeof story] => [story.id, story]),
  );
  const selectedStories: RewriteInput['selectedStories'] = [];

  for (const [id, selectionReason] of selected) {
    const story = byId.get(id);
    if (story) selectedStories.push({ story, selectionReason });
  }

  return {
    ...source,
    selectedStories,
    experienceEvidence: selection.experienceEvidence ?? [],
  };
}

export function bulletKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function validRewrite(input: RewriteInput, value: Rewrite): boolean {
  const ids = new Set(
    input.selectedStories.map(({ story }): string => story.id),
  );
  const bullets = new Set<string>();

  for (const { text, refs } of value.bullets) {
    const key = bulletKey(text);
    if (!key || /[\r\n\u2028\u2029]|<\/?[a-z!][^>]*>/i.test(text)) return false;
    if (/^\s*(?:[•●▪◦‣]|(?:[*–—-]|\d+[.)])\s)/u.test(text)) return false;
    if (bullets.has(key)) return false;
    bullets.add(key);

    const seen = new Set<string>();
    for (const { kind, value: source } of refs) {
      const identity = `${kind}:${source}`;
      if (seen.has(identity)) return false;
      seen.add(identity);

      if (
        kind === 'story'
          ? !ids.has(source)
          : !exactExcerpt(input.experience.description, source)
      )
        return false;
    }
  }

  return true;
}
