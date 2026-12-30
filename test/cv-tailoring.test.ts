import { randomUUID } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import type { CvSnapshot } from '../src/shared/contracts/cv';
import type { CvTailoringProgress } from '../src/shared/contracts/cv-tailoring';
import type { ExperienceStory } from '../src/shared/contracts/experience-stories';
import type { Experience, Profile } from '../src/shared/contracts/identity';
import type { GenerationResult } from '../src/shared/contracts/inference';
import type { OpportunityDetail } from '../src/shared/contracts/job-discovery';
import { createDispatcher } from '../src/main/ipc/dispatcher';
import { buildBaselineCv } from '../src/main/modules/documents/cv/baseline';
import type {
  Rewrite,
  Selection,
  SelectionInput,
} from '../src/main/modules/documents/cv/tailoring-evidence';
import {
  openTailoringModel,
  TailoringPassError,
  type TailoringCheckpoint,
  type TailoringModel,
} from '../src/main/modules/documents/cv/tailoring-model';
import { createCvTailoringModule } from '../src/main/modules/documents/cv/tailoring.module';
import { CvTailoringService } from '../src/main/modules/documents/cv/tailoring.service';
import type { GenerationEntry } from '../src/main/modules/inference/generation-scheduler';
import type { InferenceService } from '../src/main/modules/inference/inference.service';

const now = '2026-12-25T00:00:00.000Z';
const target = {
  opportunityId: randomUUID(),
  captureId: randomUUID(),
  extractionId: randomUUID(),
};
const jd: NonNullable<NonNullable<OpportunityDetail['extraction']>['jd']> = {
  schemaVersion: 1,
  classification: 'job_description',
  title: { text: 'Retail Data Analyst' },
  company: null,
  location: null,
  responsibilities: [{ text: 'Identify trends' }],
  requiredSkills: [{ text: 'Excel' }, { text: 'SQL' }],
  preferredSkills: [{ text: 'Power BI' }],
  educationRequirements: [],
  minimumYearsExperience: null,
  seniority: null,
  estimatedExperienceBand: null,
  employmentType: null,
  workArrangement: null,
  inferences: [],
};

const profile: Profile = {
  id: 'local',
  displayName: 'Synthetic Person',
  location: 'Synthetic location',
  summary: 'Summary never sent to inference.',
  currentRole: null,
  currentStage: null,
  createdAt: now,
  updatedAt: now,
};

function experience(patch: Partial<Experience> = {}): Experience {
  return {
    id: randomUUID(),
    profileId: profile.id,
    category: 'employment',
    organisation: 'Maple & Thread',
    roleTitle: 'Fashion Retail Merchandiser',
    startDate: '2020',
    endDate: '2025-04',
    description: 'Supported buying and merchandising.',
    verificationStatus: 'user_confirmed',
    sourceDocumentId: null,
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

// Adapted from the E02 career-change fixture. Database-only fields are synthetic.
function story(
  experienceId: string,
  patch: Partial<ExperienceStory> = {},
): ExperienceStory {
  return {
    id: randomUUID(),
    experienceId,
    verificationStatus: 'user_confirmed',
    title: 'Category reporting',
    situation: null,
    task: null,
    action:
      'Reviewed weekly sales and stock figures in Excel with pivot tables and lookup formulas.',
    result: null,
    evidence: [],
    provenance: null,
    sourceDocumentId: null,
    sourceName: null,
    createdAt: now,
    updatedAt: now,
    ...patch,
  };
}

function opportunity(): OpportunityDetail {
  return {
    opportunityId: target.opportunityId,
    verifiedCaptureId: target.captureId,
    title: 'Retail Data Analyst',
    company: 'Example',
    location: null,
    latestSource: null,
    decision: 'saved',
    applicationId: null,
    verified: true,
    extractionStatus: 'ready',
    matchStatus: 'stale_extraction',
    coverage: null,
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    sources: [],
    sourcesTruncated: false,
    canonicalUrl: 'https://example.test/job',
    verifiedAt: now,
    postingText: 'Raw capture not sent to the model.',
    postingTextTruncated: false,
    extraction: {
      id: target.extractionId,
      captureId: target.captureId,
      status: 'extracted',
      jd,
      errorCode: null,
      diagnostics: [],
      provenance: null,
      startedAt: now,
      finishedAt: now,
    },
    match: null,
    skillFreshness: 'stale_extraction',
  };
}

function emptySelection(): Selection {
  return { selectedStories: [] };
}

function pick(id: string): Selection {
  return {
    selectedStories: [
      {
        storyId: id,
        match: 'transferable',
        reason: 'Demonstrated reporting.',
        matchedCompetencies: ['Excel'],
      },
    ],
  };
}

interface Fixture {
  retail: Experience;
  project: Experience;
  experienceRows: Experience[];
  selected: ExperienceStory;
  storyRows: ExperienceStory[];
  skills: string[];
  item: OpportunityDetail;
  sources: ConstructorParameters<typeof CvTailoringService>[0];
}

function setup(): Fixture {
  const retail = experience();
  const project = experience({
    category: 'project',
    roleTitle: 'Portfolio',
    description: 'Queried a sample database.',
  });
  const wrongJob = experience({
    roleTitle: 'Receptionist',
    description: 'Welcomed visitors.',
  });
  const sparse = experience({ roleTitle: 'Assistant', description: '' });
  const education = experience({
    category: 'education',
    roleTitle: 'Coursework',
  });
  const unconfirmed = experience({ verificationStatus: 'unconfirmed' });
  const experienceRows = [
    retail,
    project,
    wrongJob,
    sparse,
    education,
    unconfirmed,
  ];
  const selected = story(retail.id);
  const storyRows = [
    selected,
    story(project.id),
    story(retail.id, { verificationStatus: 'unconfirmed' }),
  ];
  const skills = [
    'Excel (advanced)',
    'SQL (introductory course completed)',
    'VBA',
  ];
  const item = opportunity();

  return {
    retail,
    project,
    experienceRows,
    selected,
    storyRows,
    skills,
    item,
    sources: {
      identity: {
        getProfile: (): Profile => profile,
        listExperiences: (): Experience[] => experienceRows,
        listConfirmedSkills: (): string[] => skills,
      },
      stories: {
        list: (): { items: ExperienceStory[]; extractions: [] } => ({
          items: storyRows,
          extractions: [],
        }),
      },
      getOpportunity: (): OpportunityDetail => item,
    },
  };
}

async function review(
  service: CvTailoringService,
  runId: string,
): Promise<CvTailoringProgress> {
  return vi.waitFor((): CvTailoringProgress => {
    const progress = service.get(runId);
    expect(progress.phase).toBe('review');
    return progress;
  });
}

it('runs passes per experience, freezes confirmed evidence, and retries only the failed rewrite', async (): Promise<void> => {
  const fixture = setup();
  const { retail, project, selected, experienceRows, skills, sources } =
    fixture;
  const original = buildBaselineCv({
    profile,
    experiences: experienceRows,
    skills,
  });
  const originalSkills = [...skills];
  const originalExcerpt = project.description;

  const text =
    'Analysed weekly sales and stock figures using Excel pivot tables and lookup formulas.';
  const rewrite: Rewrite = {
    bullets: [{ text, refs: [{ kind: 'story', value: selected.id }] }],
  };
  const client = modelClient(true);
  client.generate
    .mockResolvedValueOnce(completed(pick(selected.id)))
    .mockResolvedValueOnce({ ...completed(null), status: 'failed' })
    .mockResolvedValueOnce(completed(emptySelection()))
    .mockResolvedValueOnce(
      completed({
        selectedStories: [],
        experienceEvidence: [
          { excerpt: originalExcerpt, reason: 'Course project.' },
        ],
      }),
    )
    .mockResolvedValueOnce(completed({ bullets: [] }))
    .mockResolvedValueOnce(
      completed({
        bullets: [{ ...rewrite.bullets[0], text: originalExcerpt }],
      }),
    )
    .mockResolvedValueOnce(completed(rewrite));
  const service = new CvTailoringService(
    sources,
    (): Promise<TailoringModel> => openTailoringModel(client),
  );
  const { runId } = service.start(target);
  expect((): CvTailoringProgress => service.start(target)).toThrow(
    'already open',
  );

  retail.description = 'Edited after the operation started.';
  skills.push('Edited after start');
  selected.action = 'Edited action';
  expect(await review(service, runId)).toMatchObject({
    total: 3,
    failed: 1,
    issue: 'inference',
    unchanged: 3,
    rewritten: 0,
  });
  expect((): CvSnapshot => service.finish(runId, false)).toThrow(
    'failed entries',
  );

  const selectionPayload = client.generate.mock.calls[0][0].messages[1].content;
  const input: SelectionInput = JSON.parse(selectionPayload);
  expect(input.skills).toEqual(originalSkills);
  expect(input.experience.description).toBe(
    'Supported buying and merchandising.',
  );
  expect(input.stories).toEqual([
    expect.objectContaining({
      id: selected.id,
      action: expect.stringContaining('pivot tables'),
    }),
  ]);
  expect(selectionPayload).not.toMatch(
    /Synthetic Person|Edited action|profileId|Raw capture|experienceId/,
  );

  service.retry(runId);
  expect(await review(service, runId)).toMatchObject({
    failed: 1,
    issue: 'invalid_output',
  });

  service.retry(runId);
  expect(await review(service, runId)).toMatchObject({
    failed: 0,
    unchanged: 3,
    rewritten: 1,
  });
  const requests = client.generate.mock.calls.map(
    ([entry]): GenerationEntry => entry,
  );
  const operations = requests.map(
    ({ telemetryOperation }): string | undefined => telemetryOperation,
  );
  expect(operations).toEqual([
    'tailoring.selection-v5',
    'tailoring.rewrite-v1',
    'tailoring.selection-v5',
    'tailoring.selection-v5',
    'tailoring.rewrite-v1',
    'tailoring.rewrite-v1',
    'tailoring.rewrite-v1',
  ]);
  expect(requests[5].messages).toEqual(requests[1].messages);
  expect(requests[6].messages).toEqual(requests[1].messages);

  const expected = structuredClone(original);
  expected.content.experience![0].bullets = [text];
  expect(service.finish(runId, false)).toEqual(expected);
  expect(retail.description).toBe('Edited after the operation started.');
  expect(service.isActive()).toBe(false);
});

it('rejects stale targets and removed evidence, but allows explicit original fallback without a model', async (): Promise<void> => {
  const { sources, experienceRows, skills, item, storyRows } = setup();
  const open = vi.fn(async (): Promise<never> => {
    throw new TailoringPassError('model');
  });
  const service = new CvTailoringService(sources, open);
  expect(
    (): CvTailoringProgress =>
      service.start({ ...target, extractionId: randomUUID() }),
  ).toThrow('changed');
  expect(open).not.toHaveBeenCalled();

  const first = service.start(target);
  expect(await review(service, first.runId)).toMatchObject({
    failed: 3,
    issue: 'model',
  });
  expect(service.finish(first.runId, true)).toEqual(
    buildBaselineCv({ profile, experiences: experienceRows, skills }),
  );

  const second = service.start(target);
  await review(service, second.runId);
  storyRows.shift();
  expect((): CvSnapshot => service.finish(second.runId, true)).toThrow(
    'evidence was removed',
  );
  expect(service.isActive()).toBe(false);

  const third = service.start(target);
  await review(service, third.runId);
  item.verifiedCaptureId = randomUUID();
  expect((): CvTailoringProgress => service.retry(third.runId)).toThrow(
    'changed',
  );
  expect(service.isActive()).toBe(false);
});

it('invalidates cancelled work and rejects untrusted IPC inputs', async (): Promise<void> => {
  const { sources } = setup();
  const late = Promise.withResolvers<GenerationResult>();
  const client = modelClient(true);
  client.generate
    .mockReturnValueOnce(late.promise)
    .mockResolvedValue(completed(emptySelection()));
  const service = new CvTailoringService(
    sources,
    (): Promise<TailoringModel> => openTailoringModel(client),
  );
  const dispatcher = createDispatcher([createCvTailoringModule(service)]);
  expect(
    await dispatcher.dispatch({
      module: 'cvTailoring',
      version: 1,
      action: 'start',
      payload: { ...target, jd: 'renderer data' },
    }),
  ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });

  const first = service.start(target);
  await vi.waitFor((): void => {
    expect(client.generate).toHaveBeenCalledTimes(1);
  });
  expect(service.cancel(first.runId)).toBe(true);
  const second = service.start(target);
  late.resolve(
    completed({
      selectedStories: [],
      experienceEvidence: [
        { excerpt: 'Supported buying and merchandising.', reason: 'Late' },
      ],
    }),
  );
  await review(service, second.runId);
  expect(client.generate).toHaveBeenCalledTimes(4);
  for (const [entry] of client.generate.mock.calls) {
    expect(entry.telemetryOperation).toBe('tailoring.selection-v5');
  }
  expect((): CvTailoringProgress => service.get(first.runId)).toThrow('ended');
  service.cancel(second.runId);
});

interface ModelClient {
  getSettingsSnapshot: InferenceService['getSettingsSnapshot'];
  getModelDetails: InferenceService['getModelDetails'];
  generate: Mock<InferenceService['generate']>;
}

function modelClient(
  supportsThinking: boolean,
  capacity = 32_768,
): ModelClient {
  const getSettingsSnapshot = vi.fn(
    async (): ReturnType<InferenceService['getSettingsSnapshot']> => ({
      settings: {
        providerId: 'ollama',
        modelId: 'test',
        mode: 'local_only',
        generationTimeoutMs: null,
        updatedAt: now,
      },
      resolvedModel: {
        providerId: 'ollama',
        id: 'test',
        displayName: 'Test',
        installed: true,
        locality: 'local',
      },
      warnings: [],
    }),
  );
  const getModelDetails = vi.fn(
    async (): ReturnType<InferenceService['getModelDetails']> => ({
      supportsThinking,
      maxContextTokens: capacity,
      configuredContextTokens: null,
      supportsContextOverride: true,
    }),
  );
  const generate = vi.fn<InferenceService['generate']>();
  return { getSettingsSnapshot, getModelDetails, generate };
}

function completed(output: GenerationResult['output']): GenerationResult {
  return {
    requestId: randomUUID(),
    status: 'completed',
    providerId: 'ollama',
    modelId: 'test',
    output,
    toolCalls: [],
    usage: null,
  };
}

it('validates scoped references, uses the interactive thinking budget, and publishes only queue activity', async (): Promise<void> => {
  const client = modelClient(true);
  const input: SelectionInput = {
    experience: experience(),
    stories: [story('local')],
    skills: ['Excel', 'SQL'],
    jd: {
      title: 'Analyst',
      responsibilities: [],
      requiredSkills: ['Excel'],
      preferredSkills: [],
      educationRequirements: [],
    },
  };
  const selected = pick(input.stories[0].id);
  client.generate
    .mockResolvedValueOnce(completed(pick('foreign-story')))
    .mockImplementationOnce(
      async ({ execution }: GenerationEntry): Promise<GenerationResult> => {
        const event = { requestId: randomUUID(), at: now, seq: 1 };
        execution.onEvent?.({
          ...event,
          kind: 'started',
          providerId: 'ollama',
        });
        execution.onEvent?.({
          ...event,
          kind: 'thinking_delta',
          text: 'not a UI payload',
        });
        return completed(selected);
      },
    );

  const rewrite = {
    bullets: [
      {
        text: 'Used SQL in this role.',
        refs: [{ kind: 'story', value: 'other-role' }],
      },
    ],
  };
  client.generate.mockResolvedValue(completed(rewrite));
  const model = await openTailoringModel(client);
  const onActivity = vi.fn();
  const run = { signal: new AbortController().signal, onActivity };
  const checkpoint: TailoringCheckpoint = { nextPass: 0 };
  await expect(model.runEntry(input, checkpoint, run)).rejects.toMatchObject({
    issue: 'invalid_output',
  });
  expect(checkpoint.rewriteInput?.selectedStories[0].story.id).toBe(
    input.stories[0].id,
  );
  expect(onActivity.mock.calls).toEqual([
    ['queued', 'selecting'],
    ['queued', 'selecting'],
    ['started', 'selecting'],
    ['queued', 'rewriting'],
    ['queued', 'rewriting'],
  ]);
  const [entry] = client.generate.mock.calls[0];
  expect(entry).toMatchObject({
    thinking: true,
    limits: { contextTokens: 18_000 },
    execution: { priority: 'interactive', signal: run.signal },
    toolNames: [],
  });
  expect(entry.limits?.maxOutputTokens).toBeGreaterThan(10_000);
  expect(entry.limits?.maxOutputTokens).toBeLessThan(18_000);
  expect(client.generate).toHaveBeenCalledTimes(4);
});

it('does not request thinking from unsupported models and rejects oversized inputs without truncating', async (): Promise<void> => {
  const client = modelClient(false, 8_192);
  client.generate.mockResolvedValue(completed(emptySelection()));
  const model = await openTailoringModel(client);
  const run = { signal: new AbortController().signal, onActivity: vi.fn() };
  const input: SelectionInput = {
    experience: experience(),
    stories: [],
    skills: ['Excel'],
    jd: {
      title: 'Firmware Developer',
      responsibilities: [],
      requiredSkills: [],
      preferredSkills: [],
      educationRequirements: [],
    },
  };
  await expect(model.runEntry(input, { nextPass: 0 }, run)).resolves.toEqual(
    [],
  );
  expect(client.generate.mock.calls[0][0]).toMatchObject({
    thinking: undefined,
    limits: { contextTokens: 8_192, maxOutputTokens: 2_048 },
  });

  input.experience.description = 'Confirmed evidence. '.repeat(1000);
  await expect(
    model.runEntry(input, { nextPass: 0 }, run),
  ).rejects.toMatchObject({
    issue: 'limit',
  });
  expect(client.generate).toHaveBeenCalledTimes(1);
});
