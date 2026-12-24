import { z } from 'zod';

export const CVS_MODULE_ID = 'cvs';
export const CVS_API_VERSION = 1;

const id = z.string().uuid();

export const CV_LIMITS = Object.freeze({
  maxEntries: 40,
  maxBullets: 12,
  maxBulletChars: 400,
  maxSkills: 60,
  maxStories: 40,
});

/** One entry on a CV: a job, a qualification, a project or anything else. */
export const cvEntrySchema = z.strictObject({
  kind: z.enum(['work', 'education', 'project', 'other']),
  title: z.string().max(200),
  organisation: z.string().max(200).nullable(),
  start: z.string().max(40).nullable(),
  end: z.string().max(40).nullable(),
  bullets: z
    .array(z.string().max(CV_LIMITS.maxBulletChars))
    .max(CV_LIMITS.maxBullets * 2),
});
export type CvEntry = z.infer<typeof cvEntrySchema>;

/**
 * An editable CV: what the person's uploaded CV says (plus what they've told
 * Kompas since), as data rather than a file. The base CV is rebuilt from
 * their latest CV import and profile; a tailored CV is the base reshaped for
 * one role. Rendered with the same clean template either way.
 */
export const cvContentSchema = z.strictObject({
  name: z.string().max(200),
  headline: z.string().max(200),
  email: z.string().max(200).nullable(),
  phone: z.string().max(60).nullable(),
  location: z.string().max(200).nullable(),
  summary: z.string().max(2000),
  entries: z.array(cvEntrySchema).max(CV_LIMITS.maxEntries),
  skills: z.array(z.string().max(120)).max(CV_LIMITS.maxSkills),
  /**
   * Things the person told the companion (a skill and their story), used
   * as evidence when tailoring; not printed as entries of their own.
   */
  stories: z
    .array(
      z.strictObject({
        topic: z.string().max(200),
        text: z.string().max(4000),
      }),
    )
    .max(CV_LIMITS.maxStories),
});
export type CvContent = z.infer<typeof cvContentSchema>;

export const TAILORED_CV_STATUSES = ['writing', 'ready', 'failed'] as const;

/** A CV tailored to one role, and the files it was written to. */
export const tailoredCvSchema = z.strictObject({
  id,
  opportunityId: id,
  roleTitle: z.string(),
  company: z.string().nullable(),
  status: z.enum(TAILORED_CV_STATUSES),
  /** Why it failed: `no_base_cv` (nothing to work from) or `render_failed`. */
  errorCode: z.string().max(60).nullable(),
  pdfDocumentId: id.nullable(),
  docxDocumentId: id.nullable(),
  /** Written with the local model (true) or by Kompas's own rules. */
  usedModel: z.boolean(),
  /**
   * What the role asks for that the CV doesn't show yet (most important
   * first), for the companion to ask about. Answers rewrite the CV.
   */
  missing: z.array(z.string().max(2000)).max(10),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TailoredCv = z.infer<typeof tailoredCvSchema>;

export const cvsTailorInput = z.strictObject({ opportunityId: id });
export const cvsTailorOutput = z.strictObject({ item: tailoredCvSchema });
export const cvsGetInput = z.strictObject({ opportunityId: id });
export const cvsGetOutput = z.strictObject({
  item: tailoredCvSchema.nullable(),
});
export const cvsListInput = z.strictObject({}).optional();
export const cvsListOutput = z.strictObject({
  items: z.array(tailoredCvSchema),
});
