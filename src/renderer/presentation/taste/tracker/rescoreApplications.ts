import {
  getReviewOpportunity,
  listTailoredCvs,
  refreshOpportunityMatch,
} from '../../../api';

/*
 * After Kopi learns something (wherever you answered her), every role
 * you've applied to is re-scored against your profile, so the history and
 * its dialogs show the match as it stands now. Answers can come quickly,
 * so re-scores never overlap: one more round runs after the current one
 * when something new came in meanwhile.
 */

let running: Promise<void> | null = null;
let again = false;

/** The roles you've applied to: the ones a tailored CV was made for. */
async function appliedRoles(): Promise<string[]> {
  const cvs = await listTailoredCvs();
  const ids = [...new Set(cvs.map((cv) => cv.opportunityId))];
  const roles = await Promise.all(
    ids.map((id) => getReviewOpportunity(id).catch(() => null)),
  );

  return roles
    .filter((role) => role?.applicationId)
    .map((role) => role!.opportunityId);
}

async function rescoreAll(): Promise<void> {
  const ids = await appliedRoles();

  // One role that can't be scored (its ad gone, say) doesn't stop the rest.
  await Promise.all(
    ids.map((id) => refreshOpportunityMatch(id).catch(() => null)),
  );
}

/**
 * Re-scores your applications' matches in the background. Resolves once
 * there's nothing left to re-score.
 */
export function rescoreApplications(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }

  running = (async () => {
    do {
      again = false;
      try {
        await rescoreAll();
      } catch {
        // The history couldn't be read: it's re-scored on the next answer,
        // and each dialog re-scores its own role when it opens.
      }
    } while (again);
    running = null;
  })();

  return running;
}
