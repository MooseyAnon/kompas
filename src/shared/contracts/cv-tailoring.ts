import { z } from 'zod';
import { cvSnapshotSchema } from './cv';

export const CV_TAILORING_MODULE_ID = 'cvTailoring';
export const CV_TAILORING_API_VERSION = 1;

export const cvTailoringTargetSchema = z.strictObject({
  opportunityId: z.uuid(),
  captureId: z.uuid(),
  extractionId: z.uuid(),
});

export const cvTailoringRunSchema = z.strictObject({ runId: z.uuid() });
export const cvTailoringFinishSchema = cvTailoringRunSchema.extend({
  keepOriginalForFailures: z.boolean(),
});

const count = z.number().int().nonnegative();
const progress = z.strictObject({
  phase: z.enum(['preparing', 'queued', 'selecting', 'rewriting', 'review']),
  current: count,
  total: count,
  rewritten: count,
  unchanged: count,
  failed: count,
  issue: z
    .enum(['model', 'limit', 'inference', 'invalid_output', 'internal'])
    .nullable(),
});

export const cvTailoringProgressSchema = cvTailoringRunSchema.extend(
  progress.shape,
);
export const cvTailoringCancelSchema = z.strictObject({
  cancelled: z.boolean(),
});
export const cvTailoringDraftSchema = z.strictObject({
  snapshot: cvSnapshotSchema,
});

export type CvTailoringTarget = z.infer<typeof cvTailoringTargetSchema>;
export type CvTailoringProgress = z.infer<typeof cvTailoringProgressSchema>;
export type CvTailoringIssue = NonNullable<CvTailoringProgress['issue']>;
