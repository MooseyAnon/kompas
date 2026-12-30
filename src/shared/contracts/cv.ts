import { z } from 'zod';
import {
  confirmedSkillsSchema,
  DISPLAY_NAME_MAX,
  isoDateSchema,
  LONG_TEXT_MAX,
  ROLE_TITLE_MAX,
  SHORT_TEXT_MAX,
} from './identity';

export const CLASSIC_CV_TEMPLATE_ID = 'classic';
const cvTemplateIdSchema = z.literal(CLASSIC_CV_TEMPLATE_ID);

export const cvTemplatesSchema = z.array(
  z.strictObject({
    id: cvTemplateIdSchema,
    displayName: z.string().min(1),
    description: z.string().optional(),
  }),
);
export const cvPreviewSchema = z.strictObject({ html: z.string() });
export const cvExportSchema = z.strictObject({ cancelled: z.boolean() });
export const generatedCvIdsSchema = z.array(z.string().uuid());

const name = z.string().trim().min(1).max(DISPLAY_NAME_MAX);
const shortText = z.string().trim().min(1).max(SHORT_TEXT_MAX);
const longText = z.string().trim().min(1).max(LONG_TEXT_MAX);

const personalSchema = z.strictObject({
  name: name.optional(),
  location: shortText.optional(),
  email: shortText.optional(),
  phone: shortText.optional(),
  website: shortText.optional(),
});

export const cvEntrySchema = z.strictObject({
  id: z.string().min(1),
  profileExperienceId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(ROLE_TITLE_MAX),
  organisation: shortText.optional(),
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
  bullets: z.array(longText).optional(),
});

export const cvContentSchema = z
  .strictObject({
    version: z.literal(1),
    personal: personalSchema.optional(),
    summary: longText.optional(),
    experience: z.array(cvEntrySchema).optional(),
    skills: confirmedSkillsSchema.optional(),
    education: z.array(cvEntrySchema).optional(),
    projects: z.array(cvEntrySchema).optional(),
  })
  .refine(({ experience, education, projects }): boolean => {
    const entries = [
      ...(experience ?? []),
      ...(education ?? []),
      ...(projects ?? []),
    ];

    return new Set(entries.map(({ id }): string => id)).size === entries.length;
  }, 'CV entry IDs must be unique.');

/** Saved working-copy input; PDF bytes and document ID are not editable. */
export const cvSnapshotSchema = z.strictObject({
  displayName: name,
  templateId: cvTemplateIdSchema,
  content: cvContentSchema,
});

export type CvEntry = z.infer<typeof cvEntrySchema>;
export type CvContent = z.infer<typeof cvContentSchema>;
export type CvSnapshot = z.infer<typeof cvSnapshotSchema>;
export type CvTemplateMetadata = z.infer<typeof cvTemplatesSchema>[number];
