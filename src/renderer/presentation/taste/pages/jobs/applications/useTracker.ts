import type { Application } from '../../../../../../shared/contracts/applications';
import {
  getApplication,
  recordApplicationStage,
  updateApplication,
} from '../../../../../api';
import { STAGE_FOR, type TrackerStatus } from './status';

/**
 * Records a new status on an application and returns it fresh. Back to
 * Ready also clears the applied date, so it no longer counts as sent.
 */
export async function moveApplication(
  applicationId: string,
  status: TrackerStatus,
): Promise<Application> {
  await recordApplicationStage({ applicationId, ...STAGE_FOR[status] });

  if (status === 'ready')
    await updateApplication({ id: applicationId, patch: { appliedAt: null } });

  return (await getApplication(applicationId)).application;
}
