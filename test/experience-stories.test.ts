import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openStorage, type Storage } from '../src/main/core/storage';
import { createAppDispatcher } from '../src/main/core/registry';
import { IdentityRepository } from '../src/main/modules/identity/identity.repository';
import { IdentityService } from '../src/main/modules/identity/identity.service';
import type { SummaryInference } from '../src/main/modules/identity/identity.summary';
import { StoriesRepository } from '../src/main/modules/identity/stories.repository';
import { StoriesService } from '../src/main/modules/identity/stories.service';
import type {
  ApplyImportInput,
  GenerationResult,
  StoriesList,
  StorySource,
} from '../src/shared/contracts';

const detail = 'Automated daily checks. Reduced review time by 20%.';
const proposal = {
  title: 'Daily checks',
  situation: null,
  task: null,
  action: 'Automated daily checks.',
  result: null,
  evidence: ['Automated daily checks.'],
};
const fields = {
  title: 'Manual story',
  situation: null,
  task: null,
  action: 'Checked reports',
  result: null,
};
const at = '2026-12-21T00:00:00.000Z';
let directory: string;
let storage: Storage;

beforeEach((): void => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kompas-stories-'));
  storage = openStorage(directory);
});

afterEach((): void => {
  storage.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

function document(profile = 'local'): string {
  const id = crypto.randomUUID();
  storage.db
    .prepare(`INSERT INTO documents
    (id, profile_id, category, original_name, media_type, relative_path, sha256, size_bytes, created_at)
    VALUES (?, ?, 'cv', 'Fixture CV', 'application/pdf', ?, ?, 0, ?)`)
    .run(id, profile, id, '0'.repeat(64), at);
  return id;
}

function response(output: GenerationResult['output']): GenerationResult {
  return {
    requestId: crypto.randomUUID(),
    providerId: 'mock',
    modelId: 'local',
    status: 'completed',
    output,
    toolCalls: [],
    usage: null,
  };
}

const snapshot: SummaryInference['getSettingsSnapshot'] = async (): ReturnType<
  SummaryInference['getSettingsSnapshot']
> => ({
  settings: {
    providerId: 'mock',
    modelId: 'local',
    mode: 'local_only',
    generationTimeoutMs: null,
    updatedAt: at,
  },
  resolvedModel: {
    id: 'local',
    displayName: 'Fixture',
    providerId: 'mock',
    installed: true,
    locality: 'local',
  },
  warnings: [],
});

function setup(
  generate?: SummaryInference['generate'],
  documentId = document(),
): {
  documentId: string;
  repository: StoriesRepository;
  stories: StoriesService;
  identity: IdentityService;
} {
  const repository = new StoriesRepository(storage.db);
  const stories = new StoriesService(
    repository,
    generate && { getSettingsSnapshot: snapshot, generate },
  );
  const identity = new IdentityService(
    new IdentityRepository(storage.db),
    () => ({
      draft: {},
      status: 'ready',
      documentId,
    }),
    stories,
  );
  return { documentId, repository, stories, identity };
}

function input(
  experiences: ApplyImportInput['experiences'] = [
    {
      decision: 'add',
      value: {
        category: 'employment',
        roleTitle: 'Analyst',
        description: detail,
      },
    },
  ],
): ApplyImportInput {
  return { importId: crypto.randomUUID(), profile: {}, experiences };
}

async function settled(stories: StoriesService): Promise<void> {
  await vi.waitFor((): void => expect(stories.isActive()).toBe(false));
}

it('queues only committed adds and replacements, from saved values, without waiting for inference', async (): Promise<void> => {
  const work = Promise.withResolvers<GenerationResult>();
  const generate = vi.fn<SummaryInference['generate']>(
    async (): Promise<GenerationResult> => {
      expect(storage.db.inTransaction).toBe(false);
      return work.promise;
    },
  );
  const { identity, stories, documentId } = setup(generate);
  const original = identity.createExperience({
    category: 'employment',
    roleTitle: 'Original',
  });
  const keep = identity.createExperience({
    category: 'employment',
    roleTitle: 'Keep',
  });
  const invalid = input([
    {
      decision: 'replace',
      id: crypto.randomUUID(),
      value: {
        category: 'employment',
        roleTitle: 'Invalid',
      },
    },
  ]);
  expect(() => identity.applyImport(invalid)).toThrow();
  expect(stories.list().extractions).toEqual([]);

  const approved = input([
    {
      decision: 'replace',
      id: original.id,
      value: {
        category: 'employment',
        roleTitle: 'Saved role',
        description: detail,
      },
    },
    { decision: 'keep', id: keep.id },
    { decision: 'add', value: { category: 'education', roleTitle: 'Degree' } },
    { decision: 'add', value: { category: 'other', roleTitle: 'Misc' } },
    {
      decision: 'add',
      value: { category: 'project', roleTitle: 'Project', description: detail },
    },
  ]);
  const applied = identity.applyImport(approved);
  expect(applied.experiences[0]).toMatchObject({
    id: original.id,
    sourceDocumentId: null,
  });
  expect(stories.list().items).toEqual([]);
  expect(
    stories.list().extractions.map((entry): string => entry.status),
  ).toEqual(['pending', 'pending']);
  expect(identity.applyImport(approved).alreadyApplied).toBe(true);
  await vi.waitFor((): void => expect(generate).toHaveBeenCalledTimes(2));
  expect(generate.mock.calls[0][0]).toMatchObject({
    execution: { priority: 'background' },
    messages: [
      { role: 'system' },
      {
        role: 'user',
        content: JSON.stringify({
          roleTitle: 'Saved role',
          organisation: null,
          description: detail,
        }),
      },
    ],
    toolNames: [],
  });

  work.resolve(response({ stories: [proposal] }));
  await settled(stories);
  expect(stories.list(documentId).items).toHaveLength(2);
  expect(stories.list().items[0]).toMatchObject({
    verificationStatus: 'unconfirmed',
    situation: null,
    sourceDocumentId: documentId,
    evidence: proposal.evidence,
  });
});

it.each([
  { stories: [{ ...proposal, action: null }] },
  { stories: [proposal, { ...proposal, evidence: ['Nonexistent'] }] },
  { stories: Array.from({ length: 4 }, (): typeof proposal => proposal) },
  { stories: [proposal, { ...proposal, title: 'Same details' }] },
  '{broken',
])(
  'rejects an entire invalid response (%#) and allows successful retry',
  async (output): Promise<void> => {
    const generate = vi
      .fn<SummaryInference['generate']>()
      .mockResolvedValueOnce(response(output))
      .mockResolvedValueOnce(response({ stories: [] }));
    const { identity, stories, documentId } = setup(generate);
    const {
      experiences: [experience],
    } = identity.applyImport(input());
    const source = {
      experienceId: experience.id,
      sourceDocumentId: documentId,
    };
    await settled(stories);
    expect(stories.list()).toMatchObject({
      items: [],
      extractions: [{ status: 'failed' }],
    });
    expect(stories.retry(source)).toBe(true);
    expect(stories.retry(source)).toBe(false);
    await settled(stories);
    expect(stories.list()).toMatchObject({
      items: [],
      extractions: [{ status: 'completed', storyCount: 0 }],
    });

    storage.close();
    storage = openStorage(directory);
    const restarted = setup(generate, documentId);
    expect(restarted.stories.retry(source)).toBe(false);
    expect(restarted.repository.register(source)).toBe(false);
    restarted.stories.start(source);
    expect(generate).toHaveBeenCalledTimes(2);
  },
);

it('preserves provenance on edit and supports multiple sources, document deletion and experience cascade', async (): Promise<void> => {
  const generate: SummaryInference['generate'] = async () =>
    response({ stories: [proposal] });
  const first = setup(generate);
  const {
    experiences: [experience],
  } = first.identity.applyImport(input());
  await settled(first.stories);
  const [story] = first.stories.list().items;
  expect(first.repository.update(story.id, fields)).toMatchObject({
    ...fields,
    verificationStatus: 'unconfirmed',
    evidence: story.evidence,
    provenance: story.provenance,
  });
  expect(first.repository.confirm(story.id).verificationStatus).toBe(
    'user_confirmed',
  );

  const second = setup(generate);
  second.identity.applyImport(
    input([
      {
        decision: 'replace',
        id: experience.id,
        value: {
          category: 'employment',
          roleTitle: 'Updated role',
          description: detail,
        },
      },
    ]),
  );
  await settled(second.stories);
  expect(second.stories.list(second.documentId).items).toHaveLength(1);
  expect(second.stories.list(first.documentId).items[0]).toMatchObject(fields);
  storage.db
    .prepare('DELETE FROM documents WHERE id = ?')
    .run(first.documentId);
  expect(second.stories.list(first.documentId).items).toEqual([]);
  expect(second.stories.list().items[0]).toMatchObject({
    id: story.id,
    sourceDocumentId: null,
  });
  second.identity.deleteExperience(experience.id);
  expect(second.stories.list()).toEqual({ items: [], extractions: [] });
});

it.each(['edit', 'delete experience', 'delete document'])(
  'discards in-flight output after %s',
  async (change): Promise<void> => {
    const work = Promise.withResolvers<GenerationResult>();
    const { identity, stories, documentId } = setup(async () => work.promise);
    const {
      experiences: [experience],
    } = identity.applyImport(input());
    if (change === 'edit')
      identity.updateExperience(experience.id, { description: detail });
    else if (change === 'delete experience')
      identity.deleteExperience(experience.id);
    else
      storage.db.prepare('DELETE FROM documents WHERE id = ?').run(documentId);
    work.resolve(response({ stories: [proposal] }));
    await settled(stories);
    expect(stories.list().items).toEqual([]);
    expect(
      stories.list().extractions.map((entry): string => entry.status),
    ).toEqual(change === 'edit' ? ['stale'] : []);
  },
);

it('requires ownership and supports retry of a durable interrupted marker', async (): Promise<void> => {
  const first = setup();
  const {
    experiences: [experience],
  } = first.identity.applyImport(input());
  await settled(first.stories);
  expect(first.stories.list().extractions[0].status).toBe('model_unavailable');
  const source: StorySource = {
    experienceId: experience.id,
    sourceDocumentId: first.documentId,
  };
  first.repository.markPending(source);
  storage.db
    .prepare(
      'INSERT INTO profiles (id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)',
    )
    .run('other', '', at, at);
  const other = { ...source, sourceDocumentId: document('other') };
  expect(first.repository.register(other)).toBe(false);
  expect(() => first.stories.retry(other)).toThrow('not found');

  storage.close();
  storage = openStorage(directory);
  const { stories } = setup(
    async () => response({ stories: [] }),
    first.documentId,
  );
  expect(stories.list().extractions[0].status).toBe('interrupted');
  expect(stories.retry(source)).toBe(true);
  await settled(stories);
  expect(stories.list().extractions[0].status).toBe('completed');
});

it('validates manual story IPC and enforces null source and meaningful content', async (): Promise<void> => {
  const { identity } = setup();
  const experience = identity.createExperience({
    category: 'project',
    roleTitle: 'Project',
  });
  const dispatcher = createAppDispatcher({
    getAppVersion: (): string => '1',
    isStorageReady: (): boolean => true,
    storage: { db: storage.db, fileStore: storage.fileStore },
  });
  const send = (
    action: string,
    payload: unknown,
  ): ReturnType<typeof dispatcher.dispatch> =>
    dispatcher.dispatch({
      requestId: crypto.randomUUID(),
      module: 'identity',
      version: 1,
      action,
      payload,
    });
  const payload = { experienceId: experience.id, fields };
  expect(
    await send('stories.create', {
      ...payload,
      fields: { ...fields, action: null },
    }),
  ).toMatchObject({ ok: false });
  expect(
    await send('stories.create', { ...payload, sourceDocumentId: document() }),
  ).toMatchObject({ ok: false });
  expect(
    await send('stories.create', {
      ...payload,
      experienceId: crypto.randomUUID(),
    }),
  ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  const created = await send('stories.create', payload);
  expect(created).toMatchObject({
    ok: true,
    data: {
      item: {
        ...fields,
        sourceDocumentId: null,
        verificationStatus: 'user_confirmed',
      },
    },
  });
  const list = await send('stories.list', {});
  if (!list.ok) throw new Error('Unable to list stories');
  const {
    items: [story],
  } = list.data as StoriesList;
  expect(await send('stories.delete', { id: story.id })).toMatchObject({
    ok: true,
  });
  expect(() =>
    storage.db
      .prepare(`INSERT INTO experience_stories
    (id, experience_id, title, action, verification_status, evidence_json, created_at, updated_at)
    VALUES ('invalid', ?, 'Title', char(10), 'unconfirmed', '[]', ?, ?)`)
      .run(experience.id, at, at),
  ).toThrow();
  expect(storage.db.pragma('foreign_key_check')).toEqual([]);
  expect(storage.db.pragma('integrity_check', { simple: true })).toBe('ok');
  expect(storage.db.pragma('index_list(experience_stories)')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'idx_experience_stories_document' }),
      expect.objectContaining({ name: 'idx_experience_stories_experience' }),
    ]),
  );
});
