import { z } from 'zod';

const id = z.string().uuid();
const starText = z.string().trim().min(1).max(2000).nullable();
export const storyFieldsObject = z.strictObject({
  title: z.string().trim().min(1).max(200),
  situation: starText,
  task: starText,
  action: starText,
  result: starText,
});
export type StoryFields = z.infer<typeof storyFieldsObject>;

export function hasStoryDetails(fields: StoryFields): boolean {
  return Boolean(
    fields.situation || fields.task || fields.action || fields.result,
  );
}

const storyFieldsSchema = storyFieldsObject.refine(hasStoryDetails, {
  message: 'Enter at least one STAR field.',
});

export const storyEvidenceSchema = z.array(z.string().min(1).max(500)).max(6);
export const storyProvenanceSchema = z.object({
  schemaVersion: z.literal(1),
  providerId: z.string(),
  modelId: z.string(),
  requestId: id,
});
export type StoryProvenance = z.infer<typeof storyProvenanceSchema>;

const storySchema = storyFieldsObject.extend({
  id,
  experienceId: id,
  sourceDocumentId: id.nullable(),
  sourceName: z.string().nullable(),
  verificationStatus: z.enum(['user_confirmed', 'unconfirmed']),
  evidence: storyEvidenceSchema,
  provenance: storyProvenanceSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ExperienceStory = z.infer<typeof storySchema>;

export const storySourceSchema = z.strictObject({
  experienceId: id,
  sourceDocumentId: id,
});
export type StorySource = z.infer<typeof storySourceSchema>;

const extractionSchema = storySourceSchema.extend({
  sourceName: z.string(),
  status: z.enum([
    'pending',
    'extracting',
    'completed',
    'interrupted',
    'model_unavailable',
    'failed',
    'stale',
  ]),
  storyCount: z.number().int().min(0).max(3).nullable(),
});
export type StoryExtraction = z.infer<typeof extractionSchema>;

export const storiesListInputSchema = z.strictObject({
  sourceDocumentId: id.optional(),
});
export const storiesListOutputSchema = z.object({
  items: z.array(storySchema),
  extractions: z.array(extractionSchema),
});
export type StoriesList = z.infer<typeof storiesListOutputSchema>;

export const storyIdInputSchema = z.strictObject({ id });
export const storyCreateInputSchema = z.strictObject({
  experienceId: id,
  fields: storyFieldsSchema,
});
export const storyUpdateInputSchema = z.strictObject({
  id,
  fields: storyFieldsSchema,
});
export const storyItemOutputSchema = z.object({ item: storySchema });
export const storyRetryOutputSchema = z.object({ started: z.boolean() });
