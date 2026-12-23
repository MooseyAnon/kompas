import {
  DOCUMENTS_API_VERSION,
  DOCUMENTS_MODULE_ID,
  documentsImportInputSchema,
  documentsImportOutputSchema,
  documentsListInputSchema,
  documentsListOutputSchema,
  documentsOpenInputSchema,
  documentsOpenOutputSchema,
  documentsRemoveInputSchema,
  documentsRemoveOutputSchema,
  documentSchema,
  type Document,
} from '../../../shared/contracts';
import {
  cvExportSchema,
  cvPreviewSchema,
  cvSnapshotSchema,
  cvTemplatesSchema,
  generatedCvIdsSchema,
  type CvSnapshot,
} from '../../../shared/contracts/cv';
import { defineCommand, type ModuleManifest } from '../../ipc/dispatcher';
import type { IdentityService } from '../identity/identity.service';
import { buildBaselineCv } from './cv/baseline';
import { listCvTemplates, renderCvPreview } from './cv/templates';
import type { CvExportResult, DocumentsService } from './documents.service';

/** Build the statically-registered `documents` module manifest (API major v1). */
export function createDocumentsModule(
  service: DocumentsService,
  identity: Pick<
    IdentityService,
    'getProfile' | 'listExperiences' | 'listConfirmedSkills'
  >,
): ModuleManifest {
  return {
    id: DOCUMENTS_MODULE_ID,
    apiMajor: DOCUMENTS_API_VERSION,
    commands: {
      import: defineCommand({
        input: documentsImportInputSchema,
        output: documentsImportOutputSchema,
        handle: (input) => service.import(input.category),
      }),
      list: defineCommand({
        input: documentsListInputSchema,
        output: documentsListOutputSchema,
        handle: () => ({ items: service.list() }),
      }),
      open: defineCommand({
        input: documentsOpenInputSchema,
        output: documentsOpenOutputSchema,
        handle: (input) => service.open(input.id),
      }),
      remove: defineCommand({
        input: documentsRemoveInputSchema,
        output: documentsRemoveOutputSchema,
        handle: (input) => service.remove(input.id),
      }),
      'cv.generatedIds': defineCommand({
        input: documentsListInputSchema,
        output: generatedCvIdsSchema,
        handle: (): string[] => service.listGeneratedCvIds(),
      }),
      'cv.baseline': defineCommand({
        input: documentsListInputSchema,
        output: cvSnapshotSchema,
        handle: (): CvSnapshot =>
          buildBaselineCv({
            profile: identity.getProfile(),
            experiences: identity.listExperiences(),
            skills: identity.listConfirmedSkills(),
          }),
      }),
      'cv.templates': defineCommand({
        input: documentsListInputSchema,
        output: cvTemplatesSchema,
        handle: listCvTemplates,
      }),
      'cv.preview': defineCommand({
        input: cvSnapshotSchema,
        output: cvPreviewSchema,
        handle: (snapshot): { html: string } => ({
          html: renderCvPreview(snapshot),
        }),
      }),
      'cv.save': defineCommand({
        input: cvSnapshotSchema,
        output: documentSchema,
        handle: (snapshot): Promise<Document> =>
          service.saveGeneratedCv(snapshot),
      }),
      'cv.load': defineCommand({
        input: documentsOpenInputSchema,
        output: cvSnapshotSchema,
        handle: ({ id }): CvSnapshot => service.loadGeneratedCv(id),
      }),
      'cv.export': defineCommand({
        input: documentsOpenInputSchema,
        output: cvExportSchema,
        handle: ({ id }): Promise<CvExportResult> =>
          service.exportGeneratedCv(id),
      }),
    },
  };
}
