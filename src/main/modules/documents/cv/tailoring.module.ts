import {
  CV_TAILORING_API_VERSION,
  CV_TAILORING_MODULE_ID,
  cvTailoringCancelSchema,
  cvTailoringDraftSchema,
  cvTailoringFinishSchema,
  cvTailoringProgressSchema,
  cvTailoringRunSchema,
  cvTailoringTargetSchema,
  type CvTailoringProgress,
} from '../../../../shared/contracts/cv-tailoring';
import type { CvSnapshot } from '../../../../shared/contracts/cv';
import { defineCommand, type ModuleManifest } from '../../../ipc/dispatcher';
import type { CvTailoringService } from './tailoring.service';

export function createCvTailoringModule(
  service: CvTailoringService,
): ModuleManifest {
  return {
    id: CV_TAILORING_MODULE_ID,
    apiMajor: CV_TAILORING_API_VERSION,
    commands: {
      start: defineCommand({
        input: cvTailoringTargetSchema,
        output: cvTailoringProgressSchema,
        handle: (target): CvTailoringProgress => service.start(target),
      }),
      get: defineCommand({
        input: cvTailoringRunSchema,
        output: cvTailoringProgressSchema,
        handle: ({ runId }): CvTailoringProgress => service.get(runId),
      }),
      retry: defineCommand({
        input: cvTailoringRunSchema,
        output: cvTailoringProgressSchema,
        handle: ({ runId }): CvTailoringProgress => service.retry(runId),
      }),
      cancel: defineCommand({
        input: cvTailoringRunSchema,
        output: cvTailoringCancelSchema,
        handle: ({ runId }): { cancelled: boolean } => ({
          cancelled: service.cancel(runId),
        }),
      }),
      finish: defineCommand({
        input: cvTailoringFinishSchema,
        output: cvTailoringDraftSchema,
        handle: ({
          runId,
          keepOriginalForFailures,
        }): { snapshot: CvSnapshot } => ({
          snapshot: service.finish(runId, keepOriginalForFailures),
        }),
      }),
    },
  };
}
