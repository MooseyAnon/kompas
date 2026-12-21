import fs from 'node:fs';
import { observeAndAdmit } from './discovery-fixtures';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { openStorage, type Storage } from '../src/main/core/storage';
import { DiscoveryRunsRepository } from '../src/main/modules/job-discovery/runs.repository';
import { DiscoveryRunsService } from '../src/main/modules/job-discovery/runs.service';
import { SavedSearchesService } from '../src/main/modules/job-discovery/saved-searches.service';
import { SavedSearchesRepository } from '../src/main/modules/job-discovery/saved-searches.repository';
import {
  validateJdOutput,
  jdModelSchema,
  interpretJd,
  jdSource,
  type JdInference,
} from '../src/main/modules/job-discovery/jd-extraction';
import { normalizePage } from '../src/main/modules/web/page-normalizer';
import {
  jsonSchemaObjectSchema,
  newJobDiscoveryConfiguration,
  type GenerationResult,
  type PageReadResult,
  generationRequestSchema,
  extractedJdSchema,
} from '../src/shared/contracts';
import type { GenerationEntry } from '../src/main/modules/inference/inference.service';
import { createAppDispatcher } from '../src/main/core/registry';

const url = 'https://acme.example/jobs/intern-123';
const text =
  'Acme seeks a Software Intern in London. Responsibilities: develop reliable software. Requires TypeScript and 3+ years of professional experience. Python is a plus. Remote work. Salary £40,000.';
const page: PageReadResult = {
  requestedUrl: url,
  url,
  title: 'Software Intern - Acme',
  status: 200,
  html: `<main><h1>Software Intern - Acme</h1><p>${text}</p></main>`,
  text,
  providerId: 'fake',
  browserId: 'fake',
  truncated: { html: false, text: false },
};
const field = (text: string) => ({ text });
const output = () => ({
  schemaVersion: 1,
  classification: 'job_description',
  title: field('Software Intern'),
  company: field('Acme'),
  location: field('London'),
  responsibilities: [field('develop reliable software')],
  requiredSkills: [field('Requires TypeScript'), field('Rust')],
  preferredSkills: [field('Python is a plus')],
  educationRequirements: [],
  minimumYearsExperience: field('3+ years of professional experience'),
  seniority: {
    value: 'internship',
    evidence: 'Software Intern',
    reason: 'Intern is a role designation.',
  },
  estimatedExperienceBand: {
    value: '0-2',
    evidence: 'Software Intern',
    reason: 'Intern roles are often entry-level; estimate only.',
  },
  employmentType: field(''),
  workArrangement: field('Remote work'),
  salaryText: field('£40,000'),
  inferences: [],
});

let storage: Storage;
let dir: string;
afterEach(() => {
  storage?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(
  inference?: JdInference,
  verified = true,
  capturedPage = page,
) {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-jd-'));
  storage = openStorage(dir);
  const repo = new DiscoveryRunsRepository(storage.db);
  const searches = new SavedSearchesService(
    new SavedSearchesRepository(storage.db),
  );
  const config = newJobDiscoveryConfiguration();
  config.name = 'Interns';
  config.intent.targetRoles = ['Software Intern'];
  const saved = searches.create({ config });
  const service = new DiscoveryRunsService(
    repo,
    searches,
    undefined,
    undefined,
    undefined,
    inference,
  );
  const run = service.start({ savedSearchId: saved.id });
  observeAndAdmit(
    repo,
    run.id,
    {
      provider: 'linkedin',
      key: '123',
      discoveredUrl: 'https://www.linkedin.com/jobs/view/123',
      collectionUrl: null,
      title: 'Software Intern',
      company: 'Acme',
      location: 'London',
      postingAge: null,
    },
    new Date().toISOString(),
  );
  repo.finish(run.id, 'completed', new Date().toISOString());
  const candidate = service.candidates({ id: run.id })[0];
  const captureId = repo.capture(
    candidate,
    capturedPage,
    new Date().toISOString(),
  )!;
  if (verified)
    repo.resolutionResult(
      run.id,
      candidate.sourceId,
      'verified',
      { captureId, verifierVersion: 1 },
      url,
      new Date().toISOString(),
    );
  return {
    service,
    repo,
    runId: run.id,
    sourceId: candidate.sourceId,
    captureId,
  };
}

function model(
  reply: unknown = output(),
): JdInference & { generate: ReturnType<typeof vi.fn> } {
  return {
    getModelDetails: async () => ({
      maxContextTokens: 32_000,
      configuredContextTokens: null,
      supportsContextOverride: true,
    }),
    getSettingsSnapshot: async () => ({
      settings: {
        mode: 'local_only',
        providerId: 'ollama',
        modelId: 'local',
        generationTimeoutMs: null,
        updatedAt: new Date().toISOString(),
      },
      resolvedModel: {
        providerId: 'ollama',
        id: 'local',
        displayName: 'Local',
        installed: true,
        locality: 'local',
        contextLength: 32_000,
      },
      warnings: [],
    }),
    generate: vi.fn(
      async (request: GenerationEntry) =>
        ({
          requestId: crypto.randomUUID(),
          providerId: 'ollama',
          modelId: 'local',
          status: 'completed',
          output:
            typeof reply === 'object' && reply !== null
              ? Object.fromEntries(
                  Object.entries(reply).filter(
                    ([key]) =>
                      request.responseFormat?.type === 'json_schema' &&
                      Object.hasOwn(
                        request.responseFormat.schema.properties,
                        key,
                      ),
                  ),
                )
              : reply,
          toolCalls: [],
          usage: null,
        }) as GenerationResult,
    ),
  };
}

it('uses a nested schema, thinking-off, job content and literal evidence for separately grounded skills', async () => {
  expect(jsonSchemaObjectSchema.safeParse(jdModelSchema).success).toBe(true);
  const inference = model();
  const { service, runId, sourceId, captureId } = fixture(inference);
  const [attempt] = await service.retryExtraction({ id: runId, sourceId });
  expect(attempt).toMatchObject({
    status: 'extracted',
    captureId,
    errorCode: null,
  });
  expect(attempt.jd?.requiredSkills).toEqual([{ text: 'Requires TypeScript' }]);
  expect(attempt.jd?.preferredSkills).toEqual([{ text: 'Python is a plus' }]);
  expect(attempt.jd?.minimumYearsExperience).toEqual({ value: 3 });
  expect(attempt.jd?.seniority?.evidence).toBe('Software Intern');
  expect(attempt.diagnostics).toContain('requiredSkills.1');
  const [request] = inference.generate.mock.calls[0];
  expect(request).toMatchObject({
    thinking: false,
    toolNames: [],
    responseFormat: { type: 'json_schema' },
  });
  expect(request.messages[1].content).toContain(text);
  expect(service.candidates({ id: runId })[0].resolutionStatus).toBe(
    'extracted',
  );
  expect(storage.db.pragma('foreign_key_check')).toEqual([]);
  expect(storage.db.pragma('integrity_check', { simple: true })).toBe('ok');
  expect(() =>
    storage.db
      .prepare('UPDATE job_jd_extractions SET diagnostics_json=? WHERE id=?')
      .run('[]', attempt.id),
  ).toThrow();
});

it('extracts from complete visible text when a long structured block is capped', async () => {
  const inference = model();
  const ending = 'END_OF_VISIBLE_JOB_DESCRIPTION';
  const fullText = `${text} ${'Additional details. '.repeat(130)} ${ending}`;
  const html = `<main><h1>${page.title}</h1><p>${fullText}</p></main>`;
  const capturedPage = {
    ...page,
    html,
    text: fullText,
    structured: normalizePage({ url, title: page.title, html }),
  };
  expect(capturedPage.structured.truncated).toBe(true);
  expect(
    capturedPage.structured.content.blocks.some(
      (block) => 'text' in block && block.text.includes(ending),
    ),
  ).toBe(false);
  const { service, repo, runId, sourceId } = fixture(
    inference,
    true,
    capturedPage,
  );
  expect(
    (await service.retryExtraction({ id: runId, sourceId }))[0],
  ).toMatchObject({
    status: 'extracted',
    errorCode: null,
  });
  expect(inference.generate.mock.calls[0][0].messages[1].content).toContain(
    ending,
  );
  expect(repo.verifiedCapture(runId, sourceId)?.rawReadPage).toEqual(
    capturedPage,
  );
  for (const truncated of [
    { html: true, text: false },
    { html: false, text: true },
  ]) {
    expect(() => jdSource({ ...capturedPage, truncated })).toThrow(
      'RESOURCE_LIMIT',
    );
  }
});

it('sends all posting sections to every page-based pass despite a sidebar heading', async () => {
  const inference = model();
  const basic = 'Basic Qualifications: analytical skills.';
  const preferred = 'Preferred Qualifications: Python or SQL.';
  const capturedPage = {
    ...page,
    html: `<div id="job-detail"><h1>${page.title}</h1>
      <div id="job-detail-body"><div class="content">
        <section><h2>Description</h2><p>${text}</p></section>
        <section><p>${basic}</p></section>
        <section><p>${preferred}</p></section>
      </div><div class="sidebar">
        <h2 class="job-details-title">Job details</h2>
      </div></div></div>`,
    text: `${page.title}\nDescription\n${text}\n${basic}\n${preferred}\nJob details`,
  };

  await interpretJd(
    capturedPage,
    inference,
    new AbortController().signal,
    60_000,
  );

  const pagePasses = inference.generate.mock.calls.slice(0, 5);
  expect(pagePasses).toHaveLength(5);
  for (const [request] of pagePasses) {
    const messages: GenerationEntry['messages'] = request.messages;
    const input = messages
      .filter((message) => message.role === 'user')
      .map((message) => message.content)
      .join('\n');

    expect(input).toContain(text);
    expect(input).toContain(basic);
    expect(input).toContain(preferred);
  }
});

it('honours a longer global target without exceeding Discovery’s remaining budget', async () => {
  const inference = model();
  const original = inference.getSettingsSnapshot;
  inference.getSettingsSnapshot = async () => {
    const snapshot = await original();
    return {
      ...snapshot,
      settings: { ...snapshot.settings, generationTimeoutMs: 900_000 },
    };
  };
  const signal = new AbortController().signal;

  const extended = await interpretJd(page, inference, signal, 1_200_000);
  expect(extended.provenance.timeoutMs).toBeLessThanOrEqual(1_200_000);
  expect(extended.provenance.timeoutMs).toBeGreaterThan(1_199_000);
  expect(inference.generate.mock.calls[8][0].limits.timeoutMs).toBe(
    extended.provenance.timeoutMs,
  );

  const bounded = await interpretJd(page, inference, signal, 4_000);
  expect(bounded.provenance.timeoutMs).toBeLessThanOrEqual(4_000);
  expect(bounded.provenance.timeoutMs).toBeGreaterThan(3_000);
  expect(inference.generate.mock.calls[17][0].limits.timeoutMs).toBe(
    bounded.provenance.timeoutMs,
  );
});

it('sanitizes malformed fields, unsupported salary and inferred years without failing the overall document', () => {
  const raw = {
    ...output(),
    salaryText: field('£90,000'),
    minimumYearsExperience: field('3'),
    requiredSkills: [null, field('TypeScript')],
  };
  const { jd, diagnostics } = validateJdOutput(raw, `${page.title}\n${text}`);
  expect(jd.salaryText).toBeNull();
  expect(jd.minimumYearsExperience).toBeNull();
  expect(jd.requiredSkills.map((s) => s.text)).toEqual(['TypeScript']);
  expect(diagnostics).toEqual(
    expect.arrayContaining(['salaryText', 'minimumYearsExperience']),
  );
});

it('runs nine focused passes and persists skills and compensation', async () => {
  const compensation =
    ' BSc required. Benefits: Private healthcare. Annual bonus up to 10%.';
  const capturedPage = {
    ...page,
    text: text + compensation,
    html: `<main><h1>${page.title}</h1><p>${text}${compensation}</p></main>`,
  };
  const inference = model({
    ...output(),
    educationRequirements: [field('BSc required')],
    benefits: [field('Private healthcare')],
    otherCompensation: [field('Annual bonus up to 10%')],
    skills: [
      {
        text: 'TypeScript',
        type: 'requiredSkill',
        evidence: 'Requires TypeScript',
      },
      { text: 'Python', type: 'preferredSkills', evidence: 'Python is a plus' },
      {
        text: 'Software development',
        type: 'inferredSkills',
        evidence: 'develop reliable software',
      },
    ],
  });
  const { service, runId, sourceId } = fixture(inference, true, capturedPage);
  const [result] = await service.retryExtraction({ id: runId, sourceId });

  expect(inference.generate).toHaveBeenCalledTimes(9);
  expect(
    inference.generate.mock.calls.map(
      ([request]) => request.messages[0].content.split('. ')[0],
    ),
  ).toEqual([
    'jd-extract-nine-pass-v5/classification',
    'jd-extract-nine-pass-v5/metadata',
    'jd-extract-nine-pass-v5/responsibilities',
    'jd-extract-nine-pass-v5/required-skills',
    'jd-extract-nine-pass-v5/preferred-skills',
    'jd-extract-nine-pass-v5/qualifications-experience',
    'jd-extract-nine-pass-v5/compensation',
    'jd-extract-nine-pass-v5/inferences',
    'jd-extract-nine-pass-v5/skill-inference',
  ]);

  const schemas = inference.generate.mock.calls.slice(3, 6).map(([request]) => {
    const format = request.responseFormat;
    if (format?.type === 'json_schema') {
      return Object.keys(format.schema.properties);
    }
  });

  expect(schemas).toEqual([
    ['requiredSkills'],
    ['preferredSkills'],
    ['educationRequirements', 'minimumYearsExperience'],
  ]);
  expect(result.jd).toMatchObject({
    requiredSkills: [field('Requires TypeScript')],
    preferredSkills: [field('Python is a plus')],
    educationRequirements: [field('BSc required')],
    minimumYearsExperience: { value: 3 },
  });

  for (const [index, [request]] of inference.generate.mock.calls.entries()) {
    if (index < 7) {
      expect(request.messages[1].content).toContain(text + compensation);
    }
    expect(request.execution.retry).toEqual({ maxRetries: 0 });
    expect(request.responseFormat?.type).toBe('json_schema');
    if (request.responseFormat?.type === 'json_schema') {
      expect(
        jsonSchemaObjectSchema.safeParse(request.responseFormat.schema).success,
      ).toBe(true);
    }
  }
  expect(result.jd?.benefits?.[0].text).toBe('Private healthcare');
  expect(result.jd?.otherCompensation?.[0].text).toBe('Annual bonus up to 10%');
  expect(result.provenance?.promptVersion).toBe('jd-extract-nine-pass-v5');
  const inferenceInput =
    inference.generate.mock.calls[7][0].messages[1].content;
  expect(inferenceInput).toBe(
    '<untrusted_job_page>\n' +
      JSON.stringify({
        title: result.jd?.title,
        responsibilities: result.jd?.responsibilities,
        requiredSkills: result.jd?.requiredSkills,
        preferredSkills: result.jd?.preferredSkills,
        educationRequirements: result.jd?.educationRequirements,
        minimumYearsExperience: result.jd?.minimumYearsExperience,
      }) +
      '\n</untrusted_job_page>',
  );
  expect(inferenceInput).not.toContain('Rust');
  expect(inferenceInput).not.toContain('Private healthcare');
  expect(inferenceInput).not.toContain('Salary');
  expect(inferenceInput).not.toContain('Remote');
  expect(result.jd?.seniority?.value).toBe('internship');

  const skillRequest = inference.generate.mock.calls[8][0];
  expect(skillRequest.messages[1].content).toBe(
    '<untrusted_job_page>\n' +
      JSON.stringify({
        responsibilities: result.jd?.responsibilities,
        requiredSkills: result.jd?.requiredSkills,
        preferredSkills: result.jd?.preferredSkills,
        educationRequirements: result.jd?.educationRequirements,
        minimumYearsExperience: result.jd?.minimumYearsExperience,
      }) +
      '\n</untrusted_job_page>',
  );
  expect(result.jd?.skills?.map((skill) => skill.text)).toEqual([
    'TypeScript',
    'Python',
    'Software development',
  ]);
  expect(extractedJdSchema.safeParse(result.jd).success).toBe(true);

  storage.close();
  storage = openStorage(dir);
  const reopened = new DiscoveryRunsRepository(storage.db);
  expect(reopened.extractions(runId, sourceId)?.[0].jd).toEqual(result.jd);
});

it('stops after an explicit not_job_description classification', async () => {
  const inference = model({ classification: 'not_job_description' });
  await expect(
    interpretJd(page, inference, new AbortController().signal, 60_000),
  ).rejects.toMatchObject({ code: 'NOT_JOB_DESCRIPTION' });
  expect(inference.generate).toHaveBeenCalledTimes(1);
});

it('continues all passes after unknown classification and saves a valid extraction', async () => {
  const inference = model({ ...output(), classification: 'unknown' });
  const { service, runId, sourceId } = fixture(inference);
  const [attempt] = await service.retryExtraction({ id: runId, sourceId });

  expect(attempt.status).toBe('extracted');
  expect(attempt.errorCode).toBeNull();
  expect(attempt.jd?.title?.text).toBe('Software Intern');
  expect(inference.generate).toHaveBeenCalledTimes(9);
});

it('still blocks malformed later sections after unknown classification', async () => {
  const inference = model('{invalid');
  inference.generate.mockResolvedValueOnce({
    requestId: crypto.randomUUID(),
    providerId: 'ollama',
    modelId: 'local',
    status: 'completed',
    output: { classification: 'unknown' },
    toolCalls: [],
    usage: null,
  });

  await expect(
    interpretJd(page, inference, new AbortController().signal, 60_000),
  ).rejects.toMatchObject({
    code: 'INVALID_SCHEMA',
    diagnostics: ['metadata'],
  });
  expect(inference.generate).toHaveBeenCalledTimes(3);
});

it('accepts missing sections and unknown inferences without repairs', async () => {
  const inference = model({ classification: 'job_description' });
  const result = await interpretJd(
    page,
    inference,
    new AbortController().signal,
    60_000,
  );
  expect(result.jd).toMatchObject({
    title: null,
    salaryText: null,
    benefits: [],
    otherCompensation: [],
    responsibilities: [],
    seniority: null,
    estimatedExperienceBand: null,
    skills: [],
  });
  expect(result.diagnostics).toEqual([]);
  expect(inference.generate).toHaveBeenCalledTimes(9);
  expect(inference.generate.mock.calls[7][0].messages[1].content).toBe(
    '<untrusted_job_page>\n' +
      JSON.stringify({
        title: null,
        responsibilities: [],
        requiredSkills: [],
        preferredSkills: [],
        educationRequirements: [],
        minimumYearsExperience: null,
      }) +
      '\n</untrusted_job_page>',
  );
  expect(inference.generate.mock.calls[8][0].messages[1].content).toBe(
    '<untrusted_job_page>\n' +
      JSON.stringify({
        responsibilities: [],
        requiredSkills: [],
        preferredSkills: [],
        educationRequirements: [],
        minimumYearsExperience: null,
      }) +
      '\n</untrusted_job_page>',
  );

  const unknown = validateJdOutput(
    {
      schemaVersion: 1,
      classification: 'job_description',
      seniority: { value: 'unknown' },
      estimatedExperienceBand: { value: 'unknown' },
    },
    text,
  );
  expect(unknown.diagnostics).toEqual([]);
});

it('keeps reduced input during inference repair and validates output against the JD', async () => {
  const inference = model();
  const generate = inference.generate.getMockImplementation()!;
  inference.generate.mockImplementation(async (request) => {
    const isInference = request.messages[0].content.startsWith(
      'jd-extract-nine-pass-v5/inferences',
    );
    if (isInference && request.messages.length === 2) {
      return {
        requestId: crypto.randomUUID(),
        providerId: 'ollama',
        modelId: 'local',
        status: 'completed',
        output: '{invalid',
        toolCalls: [],
        usage: null,
      };
    }
    const result = await generate(request);
    if (isInference) {
      result.output = {
        seniority: output().seniority,
        estimatedExperienceBand: {
          value: '0-2',
          evidence: 'Invented supporting quote',
          reason: 'Unsupported estimate',
        },
        inferences: [
          {
            field: 'working arrangement',
            value: 'remote',
            evidence: 'Remote work',
            reason: 'Explicit source wording',
          },
        ],
      };
    }
    return result;
  });

  const result = await interpretJd(
    page,
    inference,
    new AbortController().signal,
    60_000,
  );
  expect(inference.generate).toHaveBeenCalledTimes(10);
  const firstInput = inference.generate.mock.calls[7][0].messages[1].content;
  const repairInput = inference.generate.mock.calls[8][0].messages[1].content;
  expect(firstInput).toBe(repairInput);
  expect(repairInput).not.toContain('Remote work');
  expect(repairInput).not.toContain('Rust');
  expect(result.jd.seniority?.value).toBe('internship');
  expect(result.jd.estimatedExperienceBand).toBeNull();
  expect(result.jd.inferences[0]?.evidence).toBe('Remote work');
  expect(result.diagnostics).toEqual([
    'estimatedExperienceBand',
    'requiredSkills.1',
  ]);
});

it('tolerates punctuation changes, short quotes and independent placement inferences', () => {
  const source =
    'Student placement — London. Develop reliable software. ' +
    'Currently pursuing a degree. Private healthcare.';
  const result = validateJdOutput(
    {
      schemaVersion: 1,
      classification: 'job_description',
      title: field('Student placement - London'),
      responsibilities: [field('Develop reliable software')],
      seniority: {
        value: 'internship',
        evidence: 'Student placement',
        reason: 'Student role',
      },
      estimatedExperienceBand: {
        value: '0-2',
        evidence: 'Currently pursuing a degree',
        reason: 'Student role',
      },
      minimumYearsExperience: field('0'),
    },
    source,
  );

  expect(result.jd.title?.text).toBe('Student placement - London');
  expect(result.jd.responsibilities).toHaveLength(1);
  expect(result.jd.seniority?.value).toBe('internship');
  expect(result.jd.estimatedExperienceBand?.value).toBe('0-2');
  expect(result.jd.minimumYearsExperience).toBeNull();
  expect(result.diagnostics).toEqual(['minimumYearsExperience']);
});

it('reads older saved JD shapes with no compensation or skill fields', () => {
  const { jd } = validateJdOutput(output(), `${page.title}\n${text}`);
  const {
    salaryText: _salary,
    benefits: _benefits,
    otherCompensation: _other,
    skills: _skills,
    ...legacy
  } = jd;
  expect(extractedJdSchema.safeParse(legacy).success).toBe(true);
});

it('deduplicates skill names deterministically and prefers explicit requirements', () => {
  const source =
    'Develop applications with C++, C# and C. TypeScript is required. ' +
    'Node.js is desirable. Present findings to project teams.';
  const { jd, diagnostics } = validateJdOutput(
    {
      schemaVersion: 1,
      classification: 'job_description',
      responsibilities: [field(source)],
      skills: [
        {
          text: 'type script',
          type: 'inferredSkills',
          evidence: 'TypeScript is required',
        },
        {
          text: 'TypeScript',
          type: 'preferredSkills',
          evidence: 'TypeScript is required',
        },
        {
          text: ' TypeScript ',
          type: 'requiredSkill',
          evidence: 'TypeScript is required',
        },
        {
          text: 'TYPESCRIPT',
          type: 'inferredSkills',
          evidence: 'TypeScript is required',
        },
        {
          text: 'Node.js',
          type: 'preferredSkills',
          evidence: 'Node.js is desirable',
        },
        {
          text: 'Node JS',
          type: 'inferredSkills',
          evidence: 'Node.js is desirable',
        },
        {
          text: 'C++',
          type: 'requiredSkill',
          evidence: 'Develop applications with C++, C# and C',
        },
        {
          text: 'C#',
          type: 'requiredSkill',
          evidence: 'Develop applications with C++, C# and C',
        },
        {
          text: 'C',
          type: 'requiredSkill',
          evidence: 'Develop applications with C++, C# and C',
        },
        {
          text: 'Stakeholder communication',
          type: 'inferredSkills',
          evidence: 'Present findings to project teams',
        },
      ],
    },
    source,
  );

  expect(jd.skills?.map(({ text, type }) => ({ text, type }))).toEqual([
    { text: 'TypeScript', type: 'requiredSkill' },
    { text: 'Node.js', type: 'preferredSkills' },
    { text: 'C++', type: 'requiredSkill' },
    { text: 'C#', type: 'requiredSkill' },
    { text: 'C', type: 'requiredSkill' },
    { text: 'Stakeholder communication', type: 'inferredSkills' },
  ]);
  expect(diagnostics).toEqual([]);
});

it('rejects malformed skills and evidence outside the validated requirements', () => {
  const { jd, diagnostics } = validateJdOutput(
    {
      ...output(),
      skills: [
        null,
        {
          text: 'TypeScript',
          type: 'mandatory',
          evidence: 'Requires TypeScript',
        },
        { text: '', type: 'requiredSkill', evidence: 'Requires TypeScript' },
        {
          text: 'x'.repeat(301),
          type: 'inferredSkills',
          evidence: 'Requires TypeScript',
        },
        { text: 'Rust', type: 'requiredSkill', evidence: 'Rust is required' },
        {
          text: 'Remote collaboration',
          type: 'inferredSkills',
          evidence: 'Remote work',
        },
        {
          text: 'Software development',
          type: 'inferredSkills',
          evidence: 'develop reliable software',
        },
      ],
    },
    `${page.title}\n${text}`,
  );

  expect(jd.skills).toEqual([
    {
      text: 'Software development',
      type: 'inferredSkills',
      evidence: 'develop reliable software',
    },
  ]);
  expect(diagnostics).toEqual([
    'requiredSkills.1',
    'skills.0',
    'skills.1',
    'skills.2',
    'skills.3',
    'skills.4',
    'skills.5',
  ]);

  const malformed = validateJdOutput({ ...output(), skills: {} }, text);
  expect(malformed.jd.skills).toEqual([]);
  expect(malformed.diagnostics).toContain('skills');
});

it('bounds the skill list and rejects oversized evidence', () => {
  const skill = {
    text: 'TypeScript',
    type: 'requiredSkill',
    evidence: 'Requires TypeScript',
  };
  const { jd } = validateJdOutput(
    {
      ...output(),
      skills: [
        ...Array.from({ length: 50 }, () => skill),
        {
          text: 'Software development',
          type: 'inferredSkills',
          evidence: 'develop reliable software',
        },
      ],
    },
    text,
  );
  expect(jd.skills).toEqual([skill]);
  expect(
    extractedJdSchema.safeParse({ ...jd, skills: Array(51).fill(skill) })
      .success,
  ).toBe(false);

  const oversized = validateJdOutput(
    { ...output(), skills: [{ ...skill, evidence: 'a'.repeat(1501) }] },
    text,
  );
  expect(oversized.jd.skills).toEqual([]);
  expect(oversized.diagnostics).toContain('skills.0');
});

it.each([false, true])(
  'bounds skill-pass repair with repeated failure=%s',
  async (repeatedFailure) => {
    const inference = model();
    const generate = inference.generate.getMockImplementation()!;
    inference.generate.mockImplementation(async (request) => {
      const isSkillPass = request.messages[0].content.startsWith(
        'jd-extract-nine-pass-v5/skill-inference',
      );

      if (isSkillPass && (repeatedFailure || request.messages.length === 2)) {
        return {
          requestId: crypto.randomUUID(),
          providerId: 'ollama',
          modelId: 'local',
          status: 'completed',
          output: '{invalid',
          toolCalls: [],
          usage: null,
        };
      }

      return generate(request);
    });

    const extraction = interpretJd(
      page,
      inference,
      new AbortController().signal,
      60_000,
    );
    if (repeatedFailure) {
      await expect(extraction).rejects.toMatchObject({
        code: 'INVALID_SCHEMA',
        diagnostics: ['skill-inference'],
      });
    } else {
      expect((await extraction).jd.skills).toEqual([]);
    }

    expect(inference.generate).toHaveBeenCalledTimes(10);
    const initial = inference.generate.mock.calls[8][0];
    const repair = inference.generate.mock.calls[9][0];
    expect(repair.messages[1].content).toBe(initial.messages[1].content);
    expect(repair.messages[1].content).not.toContain('Remote work');
    expect(repair.messages[2].content).toContain('corrected section');
  },
);

it.each(['cancelled', 'deadline'])(
  'stops before skill inference when %s',
  async (stop) => {
    const controller = new AbortController();
    const inference = model();
    const generate = inference.generate.getMockImplementation()!;
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);

    inference.generate.mockImplementation(async (request) => {
      const result = await generate(request);
      if (
        request.messages[0].content.startsWith(
          'jd-extract-nine-pass-v5/inferences',
        )
      ) {
        if (stop === 'cancelled') {
          controller.abort();
        } else {
          clock.mockReturnValue(now + 60_001);
        }
      }

      return result;
    });

    await expect(
      interpretJd(page, inference, controller.signal, 60_000),
    ).rejects.toMatchObject({
      code: stop === 'cancelled' ? 'CANCELLED' : 'DEADLINE_REACHED',
    });
    clock.mockRestore();
    expect(inference.generate).toHaveBeenCalledTimes(8);
  },
);

it.each(['malformed', 'provider_rejected'])(
  'repairs a %s section once and keeps the other passes intact',
  async (failure) => {
    const inference = model();
    inference.generate.mockResolvedValueOnce({
      requestId: crypto.randomUUID(),
      providerId: 'ollama',
      modelId: 'local',
      status: failure === 'malformed' ? 'completed' : 'failed',
      output: '{invalid',
      ...(failure === 'provider_rejected'
        ? {
            error: { code: 'INVALID_SCHEMA', message: 'Invalid output' },
          }
        : {}),
      toolCalls: [],
      usage: null,
    });
    const result = await interpretJd(
      page,
      inference,
      new AbortController().signal,
      60_000,
    );
    expect(result.jd.title?.text).toBe('Software Intern');
    expect(inference.generate).toHaveBeenCalledTimes(10);
    expect(inference.generate.mock.calls[1][0].messages[2].content).toContain(
      'corrected section',
    );
  },
);

it('stops between passes when cancelled or the shared deadline expires', async () => {
  const controller = new AbortController();
  const inference = model();
  inference.generate.mockImplementationOnce(async () => {
    controller.abort();
    return {
      requestId: crypto.randomUUID(),
      providerId: 'ollama',
      modelId: 'local',
      status: 'completed',
      output: { classification: 'job_description' },
      toolCalls: [],
      usage: null,
    };
  });
  await expect(
    interpretJd(page, inference, controller.signal, 60_000),
  ).rejects.toMatchObject({ code: 'CANCELLED' });
  expect(inference.generate).toHaveBeenCalledTimes(1);

  const timed = model();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  timed.generate.mockImplementationOnce(async () => {
    clock.mockReturnValue(now + 60_001);
    return {
      requestId: crypto.randomUUID(),
      providerId: 'ollama',
      modelId: 'local',
      status: 'completed',
      output: { classification: 'job_description' },
      toolCalls: [],
      usage: null,
    };
  });
  try {
    await expect(
      interpretJd(page, timed, new AbortController().signal, 60_000),
    ).rejects.toMatchObject({ code: 'DEADLINE_REACHED' });
    expect(timed.generate).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});

it('retains original capture on invalid JSON and retries from the same capture without fetching', async () => {
  const inference = model('{not JSON');
  const { service, runId, sourceId, captureId, repo } = fixture(inference);
  expect(
    (await service.retryExtraction({ id: runId, sourceId }))[0].errorCode,
  ).toBe('INVALID_SCHEMA');
  expect(inference.generate).toHaveBeenCalledTimes(2);
  expect(repo.verifiedCapture(runId, sourceId)?.id).toBe(captureId);
  inference.generate.mockImplementation(async () => ({
    requestId: crypto.randomUUID(),
    providerId: 'ollama',
    modelId: 'local',
    status: 'completed',
    output: output(),
    toolCalls: [],
    usage: null,
  }));
  const attempts = await service.retryExtraction({ id: runId, sourceId });
  expect(attempts.map((item) => item.status)).toEqual(['extracted', 'failed']);
  await expect(
    service.retryExtraction({ id: runId, sourceId }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(
    storage.db
      .prepare('SELECT count(*) AS n FROM job_opportunity_captures')
      .get(),
  ).toEqual({ n: 1 });
  storage.close();
  storage = openStorage(dir);
  const reopened = new DiscoveryRunsRepository(storage.db);
  expect(
    reopened.extractions(runId, sourceId)?.map((item) => item.status),
  ).toEqual(['extracted', 'failed']);
});

it('records a model outage as retryable without inventing an extraction', async () => {
  const inference = model();
  inference.generate.mockRejectedValueOnce(new Error('provider unavailable'));
  const { service, runId, sourceId } = fixture(inference);
  const [first] = await service.retryExtraction({ id: runId, sourceId });
  expect(first).toMatchObject({
    status: 'failed',
    errorCode: 'MODEL_FAILED',
    jd: null,
  });
  expect(
    (await service.retryExtraction({ id: runId, sourceId }))[0].status,
  ).toBe('extracted');
  expect(inference.generate).toHaveBeenCalledTimes(10);
});

it('refuses a verified page that cannot fit the model context without shortening the original', async () => {
  const inference = model();
  inference.getModelDetails = async () => ({
    maxContextTokens: 8_000,
    configuredContextTokens: null,
    supportsContextOverride: true,
  });
  const longPage = {
    ...page,
    text: `${text} ${'Responsibilities and requirements. '.repeat(800)}`,
  };
  longPage.html = `<main><h1>${page.title}</h1><p>${longPage.text}</p></main>`;
  const { service, repo, runId, sourceId } = fixture(inference, true, longPage);
  expect(
    (await service.retryExtraction({ id: runId, sourceId }))[0],
  ).toMatchObject({ status: 'failed', errorCode: 'RESOURCE_LIMIT' });
  expect(inference.generate).not.toHaveBeenCalled();
  expect(repo.verifiedCapture(runId, sourceId)?.rawReadPage.text).toBe(
    longPage.text,
  );
});

it('uses adapter capacity with unknown inventory context and sends a complete long JD in bounded messages', async () => {
  const inference = model();
  const original = inference.getSettingsSnapshot;
  inference.getSettingsSnapshot = async () => {
    const snapshot = await original();
    return {
      ...snapshot,
      resolvedModel: {
        ...snapshot.resolvedModel!,
        contextLength: null,
      },
    };
  };
  const fullText = `${text} ${'Additional responsibilities. '.repeat(950)} END_OF_JOB`;
  const capturedPage = {
    ...page,
    text: fullText,
    html:
      `<nav>${'NOISE '.repeat(9_000)}</nav><main>` +
      `<h1>${page.title}</h1><p>${fullText}</p></main>`,
  };
  const { service, runId, sourceId } = fixture(inference, true, capturedPage);
  const [attempt] = await service.retryExtraction({ id: runId, sourceId });
  expect(attempt.status).toBe('extracted');
  const request = inference.generate.mock.calls[0][0];
  expect(
    generationRequestSchema.safeParse({
      ...request,
      requestId: crypto.randomUUID(),
    }).success,
  ).toBe(true);
  expect(request.messages.length).toBeGreaterThan(2);
  const userText = request.messages
    .slice(1)
    .map((message: { content: string }) =>
      message.content.replace(
        /^<untrusted_job_page>\n|\n<\/untrusted_job_page>$/g,
        '',
      ),
    )
    .join('');
  expect(userText.replace(/\s+/g, ' ')).toContain(
    fullText.replace(/\s+/g, ' '),
  );
  expect(userText).not.toContain('NOISE');
  expect(request.limits.contextTokens).toBeGreaterThan(8_000);
  expect(request.limits.contextTokens).toBeLessThan(32_000);
  expect(request.limits.maxOutputTokens).toBe(256);
});

it('reports unavailable adapter capacity instead of assuming an 8k context', async () => {
  const inference = model();
  inference.getModelDetails = async () => null;
  const { service, runId, sourceId } = fixture(inference);
  const [attempt] = await service.retryExtraction({ id: runId, sourceId });
  expect(attempt).toMatchObject({
    status: 'failed',
    errorCode: 'RESOURCE_LIMIT',
    diagnostics: ['MODEL_CONTEXT_UNAVAILABLE'],
  });
  expect(inference.generate).not.toHaveBeenCalled();
  expect(
    service.workflowState({ id: runId }).candidates[0].extraction.reason,
  ).toBe('MODEL_CONTEXT_UNAVAILABLE');
});

it('honours fixed runtime allocation for adapters without context overrides', async () => {
  const inference = model();
  inference.getModelDetails = async () => ({
    maxContextTokens: 131_072,
    configuredContextTokens: 4_096,
    supportsContextOverride: false,
  });
  await expect(
    interpretJd(page, inference, new AbortController().signal, 10_000),
  ).rejects.toMatchObject({
    diagnostics: expect.arrayContaining([
      'JOB_CONTEXT_EXCEEDED',
      'context_tokens:4096',
    ]),
  });
  expect(inference.generate).not.toHaveBeenCalled();
});

it('rejects unverified and collection/login pages, with no model invocation', async () => {
  const inference = model();
  const { service, runId, sourceId } = fixture(inference, false);
  await expect(
    service.retryExtraction({ id: runId, sourceId }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(inference.generate).not.toHaveBeenCalled();
  expect(() =>
    validateJdOutput(
      { ...output(), classification: 'not_job_description' },
      text,
    ),
  ).toThrow('NOT_JOB_DESCRIPTION');
});

it('validates scoped IPC requests and refuses a login page even if a stored link claims verification', async () => {
  const inference = model();
  const { runId, sourceId, repo } = fixture(inference, true, {
    ...page,
    title: 'Sign in',
    text: 'Please log in',
  });
  const service = new DiscoveryRunsService(
    repo,
    new SavedSearchesService(new SavedSearchesRepository(storage.db)),
    undefined,
    undefined,
    undefined,
    inference,
  );
  expect(
    (await service.retryExtraction({ id: runId, sourceId }))[0].errorCode,
  ).toBe('NOT_JOB_DESCRIPTION');
  expect(inference.generate).not.toHaveBeenCalled();
  const dispatcher = createAppDispatcher({
    getAppVersion: () => 'test',
    isStorageReady: () => true,
    storage,
  });
  const send = (action: string, payload: unknown) =>
    dispatcher.dispatch({
      requestId: crypto.randomUUID(),
      module: 'jobDiscovery',
      version: 1,
      action,
      payload,
    });
  expect(await send('runs.extractions', { id: runId, sourceId })).toMatchObject(
    { ok: true, data: { items: [{ errorCode: 'NOT_JOB_DESCRIPTION' }] } },
  );
  expect(
    await send('runs.extractions', {
      id: runId,
      sourceId: crypto.randomUUID(),
    }),
  ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  expect(
    await send('runs.retryExtraction', { id: runId, sourceId, url }),
  ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  expect(await send('runs.extract', { id: crypto.randomUUID() })).toMatchObject(
    { ok: false, error: { code: 'NOT_FOUND' } },
  );
});

it('enforces one active model call and the frozen deadline', async () => {
  let release!: (value: GenerationResult) => void;
  const inference = model();
  inference.generate.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const { service, runId, sourceId } = fixture(inference);
  const first = service.retryExtraction({ id: runId, sourceId });
  await vi.waitFor(() => expect(inference.generate).toHaveBeenCalledTimes(1));
  await expect(
    service.retryExtraction({ id: runId, sourceId }),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  release({
    requestId: crypto.randomUUID(),
    providerId: 'ollama',
    modelId: 'local',
    status: 'completed',
    output: output(),
    toolCalls: [],
    usage: null,
  });
  expect((await first)[0].status).toBe('extracted');
  storage.db
    .prepare('UPDATE job_discovery_runs SET started_at=? WHERE id=?')
    .run('2000-01-01T00:00:00.000Z', runId);
  await expect(service.extract({ id: runId })).rejects.toMatchObject({
    code: 'CONFLICT',
  });
});
