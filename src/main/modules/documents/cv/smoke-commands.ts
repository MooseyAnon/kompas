import { z } from 'zod';
import {
  cvSnapshotSchema,
  type CvSnapshot,
} from '../../../../shared/contracts/cv';
import {
  documentSchema,
  documentsOpenInputSchema,
  type Document,
} from '../../../../shared/contracts/documents';
import { defineCommand, type CommandDefinition } from '../../../ipc/dispatcher';
import type { IdentityService } from '../../identity/identity.service';
import type { CvExportResult, DocumentsService } from '../documents.service';
import { buildBaselineCv } from './baseline';
import { renderCvPreview } from './templates';

type ProfileReader = Pick<
  IdentityService,
  'getProfile' | 'listExperiences' | 'listConfirmedSkills'
>;

interface BaselinePreview {
  snapshot: CvSnapshot;
  html: string;
}

/** Packaged test seam. Stage 3 owns the production editor IPC and UI. */
export function createCvSmokeCommands(
  documents: DocumentsService,
  identity: ProfileReader,
): Record<string, CommandDefinition> {
  return {
    '__dev.cv.baseline': defineCommand({
      input: z.strictObject({}),
      output: z.strictObject({ snapshot: cvSnapshotSchema, html: z.string() }),
      handle: (): BaselinePreview => {
        const snapshot = buildBaselineCv({
          profile: identity.getProfile(),
          experiences: identity.listExperiences(),
          skills: identity.listConfirmedSkills(),
        });

        return { snapshot, html: renderCvPreview(snapshot) };
      },
    }),
    '__dev.cv.save': defineCommand({
      input: cvSnapshotSchema,
      output: documentSchema,
      handle: (snapshot): Promise<Document> =>
        documents.saveGeneratedCv(snapshot),
    }),
    '__dev.cv.load': defineCommand({
      input: documentsOpenInputSchema,
      output: cvSnapshotSchema,
      handle: ({ id }): CvSnapshot => documents.loadGeneratedCv(id),
    }),
    '__dev.cv.export': defineCommand({
      input: documentsOpenInputSchema,
      output: z.strictObject({ cancelled: z.boolean() }),
      handle: ({ id }): Promise<CvExportResult> =>
        documents.exportGeneratedCv(id),
    }),
  };
}
