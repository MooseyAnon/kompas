import { randomUUID } from 'node:crypto';
import {
  cvSnapshotSchema,
  type CvEntry,
  type CvSnapshot,
} from '../../../../shared/contracts/cv';
import type {
  CvTailoringIssue,
  CvTailoringProgress,
  CvTailoringTarget,
} from '../../../../shared/contracts/cv-tailoring';
import type {
  ExtractedJd,
  OpportunityDetail,
} from '../../../../shared/contracts/job-discovery';
import { AppError } from '../../../ipc/errors';
import type { IdentityService } from '../../identity/identity.service';
import type { StoriesService } from '../../identity/stories.service';
import { buildBaselineCv } from './baseline';
import {
  bulletKey,
  experienceEvidenceFields,
  projectJob,
  storyEvidenceFields,
  type SelectionInput,
} from './tailoring-evidence';
import {
  type TailoringCheckpoint,
  type TailoringModel,
  TailoringPassError,
} from './tailoring-model';

const RUN_LEASE_MS = 120_000;

interface TailoringSources {
  identity: Pick<
    IdentityService,
    'getProfile' | 'listExperiences' | 'listConfirmedSkills'
  >;
  stories: Pick<StoriesService, 'list'>;
  getOpportunity: (target: { opportunityId: string }) => OpportunityDetail;
}

type EntryResult =
  | { status: 'pending' | 'unchanged' }
  | { status: 'failed'; issue: CvTailoringIssue }
  | { status: 'rewritten'; bullets: string[] };

interface EntryWork {
  id: string;
  input: SelectionInput;
  checkpoint: TailoringCheckpoint;
  result: EntryResult;
}

interface Run {
  id: string;
  target: CvTailoringTarget;
  baseline: CvSnapshot;
  profileId: string;
  entries: EntryWork[];
  controller: AbortController;
  phase: CvTailoringProgress['phase'];
  current: number;
  model?: TailoringModel;
  lease?: ReturnType<typeof setTimeout>;
}

/** Owns one ephemeral draft run for the local workspace. */
export class CvTailoringService {
  private run: Run | undefined;

  constructor(
    private readonly sources: TailoringSources,
    private readonly openModel: () => Promise<TailoringModel>,
  ) {}

  isActive(): boolean {
    return this.run !== undefined;
  }

  start(target: CvTailoringTarget): CvTailoringProgress {
    if (this.run)
      throw new AppError('CONFLICT', 'A CV tailoring run is already open.');

    const run = this.freeze(target);
    this.run = run;
    this.renewLease(run);
    void this.process(run);

    return progress(run);
  }

  get(runId: string): CvTailoringProgress {
    const run = this.requireRun(runId);
    this.renewLease(run);
    return progress(run);
  }

  cancel(runId: string): boolean {
    const run = this.run;
    if (!run || run.id !== runId) return false;

    this.dispose(run);
    return true;
  }

  retry(runId: string): CvTailoringProgress {
    const run = this.requireReview(runId);
    this.assertSourcesCurrent(run);

    const failed = run.entries.filter(
      ({ result }): boolean => result.status === 'failed',
    );
    if (!failed.length)
      throw new AppError('CONFLICT', 'There are no failed entries to retry.');

    for (const entry of failed) entry.result = { status: 'pending' };

    this.renewLease(run);
    void this.process(run);
    return progress(run);
  }

  finish(runId: string, keepOriginalForFailures: boolean): CvSnapshot {
    const run = this.requireReview(runId);
    const hasFailures = run.entries.some(
      ({ result }): boolean => result.status === 'failed',
    );
    if (hasFailures && !keepOriginalForFailures) {
      throw new AppError(
        'CONFLICT',
        'Choose how to handle the failed entries first.',
      );
    }

    this.assertSourcesCurrent(run);
    const snapshot = assemble(run);
    this.dispose(run);
    return snapshot;
  }

  private freeze(target: CvTailoringTarget): Run {
    const jd = projectJob(this.currentJob(target));
    const { identity, stories } = this.sources;
    const profile = identity.getProfile();
    const experiences = identity.listExperiences();
    const skills = [...identity.listConfirmedSkills()];
    const baseline = buildBaselineCv({ profile, experiences, skills });
    const byId = new Map(
      experiences.map((experience): [string, typeof experience] => [
        experience.id,
        experience,
      ]),
    );
    const storiesByExperience = new Map<string, SelectionInput['stories']>();

    for (const story of stories.list().items) {
      if (story.verificationStatus !== 'user_confirmed') continue;

      const owned = storiesByExperience.get(story.experienceId) ?? [];
      const { id, title, situation, task, action, result } = story;
      owned.push(
        storyEvidenceFields.parse({
          id,
          title,
          situation,
          task,
          action,
          result,
        }),
      );
      storiesByExperience.set(story.experienceId, owned);
    }

    const entries: EntryWork[] = [];
    for (const entry of workEntries(baseline)) {
      const source = byId.get(entry.profileExperienceId ?? '');
      if (!source) continue;

      const stories = storiesByExperience.get(source.id) ?? [];
      if (!source.description.trim() && !stories.length) continue;

      const input = {
        experience: experienceEvidenceFields.parse(source),
        stories,
        skills,
        jd,
      };
      entries.push({
        id: source.id,
        input,
        checkpoint: { nextPass: 0 },
        result: { status: 'pending' },
      });
    }

    return {
      id: randomUUID(),
      target: { ...target },
      baseline,
      profileId: profile.id,
      entries,
      controller: new AbortController(),
      phase: 'preparing',
      current: 0,
    };
  }

  private currentJob(target: CvTailoringTarget): ExtractedJd {
    const item = this.sources.getOpportunity({
      opportunityId: target.opportunityId,
    });
    const extraction = item.extraction;
    if (
      item.opportunityId !== target.opportunityId ||
      item.decision !== 'saved' ||
      item.applicationId ||
      item.verifiedCaptureId !== target.captureId ||
      extraction?.captureId !== target.captureId ||
      extraction.id !== target.extractionId ||
      extraction.status !== 'extracted' ||
      !extraction.jd
    ) {
      throw new AppError(
        'CONFLICT',
        'The saved job description changed. Reopen the opportunity to try again.',
      );
    }

    return extraction.jd;
  }

  private assertSourcesCurrent(run: Run): void {
    try {
      this.currentJob(run.target);
      this.assertEvidencePresent(run);
    } catch (error) {
      this.dispose(run);
      throw error;
    }
  }

  private assertEvidencePresent(run: Run): void {
    const { identity, stories } = this.sources;
    const ids = new Set(
      identity
        .listExperiences()
        .filter(
          (source): boolean =>
            source.profileId === run.profileId &&
            source.verificationStatus === 'user_confirmed',
        )
        .map(({ id }): string => id),
    );
    const storyOwners = new Map(
      stories
        .list()
        .items.filter(
          (story): boolean => story.verificationStatus === 'user_confirmed',
        )
        .map(({ id, experienceId }): [string, string] => [id, experienceId]),
    );

    const { experience, projects, education } = run.baseline.content;
    const missingExperience = [
      ...(experience ?? []),
      ...(projects ?? []),
      ...(education ?? []),
    ].some(
      ({ profileExperienceId }): boolean =>
        !profileExperienceId || !ids.has(profileExperienceId),
    );
    const missingStory = run.entries.some((entry): boolean =>
      entry.input.stories.some(
        ({ id }): boolean => storyOwners.get(id) !== entry.id,
      ),
    );

    if (
      identity.getProfile().id !== run.profileId ||
      missingExperience ||
      missingStory
    ) {
      throw new AppError(
        'CONFLICT',
        'Confirmed source evidence was removed. Start a new tailoring run.',
      );
    }
  }

  private async process(run: Run): Promise<void> {
    run.phase = 'preparing';
    const signal = run.controller.signal;

    try {
      if (
        run.entries.some(({ result }): boolean => result.status === 'pending')
      ) {
        run.model ??= await this.openModel();
        signal.throwIfAborted();

        for (const [index, entry] of run.entries.entries()) {
          if (entry.result.status !== 'pending') continue;

          run.current = index + 1;
          await this.processEntry(run, entry, run.model);
          signal.throwIfAborted();
        }
      }
    } catch (error) {
      if (signal.aborted) return;

      // The detached run must settle even if a dependency rejects unexpectedly.
      const issue =
        error instanceof TailoringPassError ? error.issue : 'internal';
      for (const entry of run.entries) {
        if (entry.result.status === 'pending')
          entry.result = { status: 'failed', issue };
      }
    }

    if (!signal.aborted) {
      run.current = 0;
      run.phase = 'review';
    }
  }

  private async processEntry(
    run: Run,
    entry: EntryWork,
    model: TailoringModel,
  ): Promise<void> {
    const signal = run.controller.signal;

    try {
      const bullets = await model.runEntry(entry.input, entry.checkpoint, {
        signal,
        onActivity: (activity, phase): void => {
          if (this.run === run)
            run.phase = activity === 'queued' ? 'queued' : phase;
        },
      });
      signal.throwIfAborted();
      entry.result = applyRewrite(run, entry, bullets);
    } catch (error) {
      if (signal.aborted || !(error instanceof TailoringPassError)) throw error;
      entry.result = { status: 'failed', issue: error.issue };
    }
  }

  private requireRun(runId: string): Run {
    if (this.run?.id !== runId)
      throw new AppError('NOT_FOUND', 'The tailoring run has ended.');
    return this.run;
  }

  private requireReview(runId: string): Run {
    const run = this.requireRun(runId);
    if (run.phase !== 'review')
      throw new AppError('CONFLICT', 'CV tailoring is still running.');
    return run;
  }

  private renewLease(run: Run): void {
    clearTimeout(run.lease);
    run.lease = setTimeout((): void => this.dispose(run), RUN_LEASE_MS);
    run.lease.unref();
  }

  private dispose(run: Run): void {
    if (this.run !== run) return;

    this.run = undefined;
    clearTimeout(run.lease);
    run.controller.abort();
  }
}

function workEntries(snapshot: CvSnapshot): CvEntry[] {
  return [
    ...(snapshot.content.experience ?? []),
    ...(snapshot.content.projects ?? []),
  ];
}

function applyRewrite(
  run: Run,
  entry: EntryWork,
  bullets: string[],
): EntryResult {
  if (!bullets.length) return { status: 'unchanged' };

  const baseline = workEntries(run.baseline);
  const original = baseline.find(
    ({ profileExperienceId }): boolean => profileExperienceId === entry.id,
  );
  if (
    original?.bullets?.length === bullets.length &&
    original.bullets.every((text, index): boolean => text === bullets[index])
  ) {
    return { status: 'unchanged' };
  }

  // Do not add verbatim duplicates to another role's original or rewritten work.
  const existing = baseline
    .filter(
      ({ profileExperienceId }): boolean => profileExperienceId !== entry.id,
    )
    .flatMap(({ bullets }): string[] => bullets ?? []);
  for (const other of run.entries) {
    if (other !== entry && other.result.status === 'rewritten')
      existing.push(...other.result.bullets);
  }
  const keys = new Set(existing.map(bulletKey));
  if (bullets.some((text): boolean => keys.has(bulletKey(text)))) {
    return { status: 'failed', issue: 'invalid_output' };
  }

  return { status: 'rewritten', bullets };
}

function progress(run: Run): CvTailoringProgress {
  const status: CvTailoringProgress = {
    runId: run.id,
    phase: run.phase,
    current: run.current,
    total: run.entries.length,
    rewritten: 0,
    unchanged: workEntries(run.baseline).length - run.entries.length,
    failed: 0,
    issue: null,
  };

  for (const { result } of run.entries) {
    if (result.status === 'rewritten') status.rewritten++;
    if (result.status === 'unchanged') status.unchanged++;
    if (result.status === 'failed') {
      status.failed++;
      status.issue ??= result.issue;
    }
  }

  return status;
}

function assemble(run: Run): CvSnapshot {
  const byId = new Map<string, string[]>();
  for (const { id, result } of run.entries) {
    if (result.status === 'rewritten') byId.set(id, result.bullets);
  }

  const snapshot = structuredClone(run.baseline);
  for (const entry of workEntries(snapshot)) {
    const bullets = byId.get(entry.profileExperienceId ?? '');
    if (bullets) entry.bullets = bullets;
  }

  return cvSnapshotSchema.parse(snapshot);
}
