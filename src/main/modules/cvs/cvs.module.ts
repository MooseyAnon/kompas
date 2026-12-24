import {
  CVS_API_VERSION,
  CVS_MODULE_ID,
  cvsGetInput,
  cvsGetOutput,
  cvsListInput,
  cvsListOutput,
  cvsTailorInput,
  cvsTailorOutput,
} from '../../../shared/contracts';
import { defineCommand, type ModuleManifest } from '../../ipc/dispatcher';
import type { CvsService } from './cvs.service';

/** The `cvs` module: CVs tailored to roles (API major v1). */
export function createCvsModule(service: CvsService): ModuleManifest {
  return {
    id: CVS_MODULE_ID,
    apiMajor: CVS_API_VERSION,
    commands: {
      tailor: defineCommand({
        input: cvsTailorInput,
        output: cvsTailorOutput,
        handle: (input) => ({ item: service.tailor(input.opportunityId) }),
      }),
      get: defineCommand({
        input: cvsGetInput,
        output: cvsGetOutput,
        handle: (input) => ({ item: service.get(input.opportunityId) }),
      }),
      list: defineCommand({
        input: cvsListInput,
        output: cvsListOutput,
        handle: () => ({ items: service.list() }),
      }),
    },
  };
}
