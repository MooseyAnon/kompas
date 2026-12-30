import { assert, describe, expect, it, vi } from 'vitest';
import {
  cvDraftSchema,
  jsonSchemaObjectSchema,
  type JsonValue,
  type GenerationResult,
} from '../src/shared/contracts';
import type { GenerationEntry } from '../src/main/modules/inference/generation-scheduler';
import {
  safeParseJson,
  validateAgainstJsonSchema,
} from '../src/main/modules/inference/json-schema';
import {
  CvModelError,
  fullCvSchema,
  interpretFullCv,
} from '../src/main/modules/cv-imports/full-cv';
import type { ExtractedDocument } from '../src/main/modules/documents/extraction';
import { openStorage } from '../src/main/core/storage';
import { CvImportsRepository } from '../src/main/modules/cv-imports/cv-imports.repository';
import { CvImportsService } from '../src/main/modules/cv-imports/cv-imports.service';
import { parseCv } from '../src/main/modules/cv-imports/parser';
import * as legacyParser from '../src/main/modules/cv-imports/parser';
import { FULL_CV_VERSION } from '../src/main/modules/cv-imports/full-cv';
import {
  MockProvider,
  MOCK_MODELS,
} from '../src/main/modules/inference/mock-provider';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const lines = [
  'Alex Morgan',
  'alex.morgan@example.org',
  '+44 7700 900123',
  'Cardiff, UK',
  'Engineering student interested in robotics and automation.',
  'Robotics Intern',
  'Example Robotics Laboratory',
  'Jun 2025',
  'Sep 2025',
  'Built prototype sensor integrations',
  'Data Analyst',
  'Example Analytics',
  '2022',
  '2024',
  'Cardiff University',
  '2026',
  'present',
  'BEng Mechanical Engineering',
  'University of Bristol',
  '2020',
  '2021',
  'BSc Mathematics',
  'Fusion 360',
  'CAD modelling and assemblies',
  'Sensor-driven robot arm',
  'Arduino',
];
const extracted: ExtractedDocument = {
  adapterId: 'fake',
  adapterVersion: '1',
  quality: 'usable',
  warnings: [],
  text: lines.join('\n'),
  blocks: lines.map((text) => ({ text, kind: 'line' })),
};
const output = {
  name: lines[0],
  email: lines[1],
  phoneNumber: lines[2],
  location: lines[3],
  summary: lines[4],
  experience: [
    {
      title: lines[5],
      companyName: lines[6],
      startDate: '2025-06',
      endDate: '2025-09',
      experienceDetail: [lines[9]],
    },
    {
      title: lines[10],
      companyName: lines[11],
      startDate: lines[12],
      endDate: lines[13],
      experienceDetail: [],
    },
  ],
  education: [
    {
      schoolName: lines[14],
      startDate: lines[15],
      endDate: null,
      qualifications: [lines[17]],
    },
    {
      schoolName: lines[18],
      startDate: lines[19],
      endDate: lines[20],
      qualifications: [lines[21]],
    },
  ],
  skills: [{ skillName: lines[22], extraInformation: [lines[23]] }],
  projects: [{ name: lines[24], description: [], technologies: [lines[25]] }],
  inferences: [
    {
      field: 'currentStage',
      value: 'student',
      reason: 'Ongoing degree',
      evidence: 'Cardiff University',
    },
  ],
};
function section(pass: string): Record<string, JsonValue> {
  switch (pass) {
    case 'personal':
      return {
        name: output.name,
        email: output.email,
        phoneNumber: output.phoneNumber,
        location: output.location,
        summary: output.summary,
        inferences: output.inferences,
      };
    case 'employment':
      return { experience: output.experience };
    case 'education':
      return { education: output.education };
    case 'skills-projects':
      return { skills: output.skills, projects: output.projects };
    default:
      throw new Error(`Unexpected CV pass: ${pass}`);
  }
}
function client(result: unknown = section) {
  const generate = vi.fn(
    async (
      request: GenerationEntry,
      _controls?: { signal?: AbortSignal },
    ): Promise<GenerationResult> => ({
      requestId: crypto.randomUUID(),
      providerId: 'mock',
      modelId: 'mock-cv',
      status: 'completed' as const,
      output: (typeof result === 'function'
        ? result(request.messages[0].content.split('/')[1].split('.')[0])
        : result) as JsonValue,
      toolCalls: [],
      usage: null,
    }),
  );
  return {
    generate,
    getSettingsSnapshot: vi.fn(async () => ({
      settings: {
        providerId: 'mock',
        modelId: 'mock-cv',
        generationTimeoutMs: 5000,
        mode: 'local_only' as const,
        updatedAt: '',
      },
      resolvedModel: {
        providerId: 'mock',
        id: 'mock-cv',
        installed: true,
        locality: 'local' as const,
        displayName: 'Mock',
      },
      warnings: [],
    })),
  };
}

describe('bounded recursive inference schema', () => {
  it('validates nested CV output and old scalar/array shapes', () => {
    expect(jsonSchemaObjectSchema.safeParse(fullCvSchema).success).toBe(true);
    expect(validateAgainstJsonSchema(output, fullCvSchema).ok).toBe(true);
    const old = jsonSchemaObjectSchema.parse({
      type: 'object',
      properties: {
        count: { type: 'integer' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['count'],
    });
    expect(validateAgainstJsonSchema({ count: 2, tags: ['ok'] }, old).ok).toBe(
      true,
    );
    expect(validateAgainstJsonSchema({ count: 2.5 }, old).ok).toBe(false);
  });
  it('rejects forbidden/deep/unknown/oversized and malformed values and schemas', () => {
    expect(
      validateAgainstJsonSchema({ ...output, extra: 1 }, fullCvSchema).ok,
    ).toBe(false);
    expect(
      validateAgainstJsonSchema(
        {
          ...output,
          education: [{ ...output.education[0], qualifications: [3] }],
        },
        fullCvSchema,
      ).ok,
    ).toBe(false);
    expect(
      validateAgainstJsonSchema(
        {
          ...output,
          inferences: [{ ...output.inferences[0], field: 'targetRole' }],
        },
        fullCvSchema,
      ).ok,
    ).toBe(false);
    expect(
      validateAgainstJsonSchema(
        { ...output, summary: 'x'.repeat(5001) },
        fullCvSchema,
      ).ok,
    ).toBe(false);
    expect(
      validateAgainstJsonSchema(
        {
          ...output,
          projects: [
            {
              ...output.projects[0],
              technologies: [JSON.parse('{"__proto__":1}')],
            },
          ],
        },
        fullCvSchema,
      ).ok,
    ).toBe(false);
    expect(safeParseJson('{"a":{"constructor":{}}}')).toBeUndefined();
    expect(safeParseJson('x'.repeat(200001))).toBeUndefined();
    expect(
      jsonSchemaObjectSchema.safeParse({
        type: 'object',
        properties: { bad: { type: 'string', pattern: '.*' } },
      }).success,
    ).toBe(false);
    let deep: unknown = { type: 'string' };
    for (let i = 0; i < 12; i++) deep = { type: 'array', items: deep };
    expect(
      jsonSchemaObjectSchema.safeParse({ type: 'object', properties: { deep } })
        .success,
    ).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: 65 }, (_, i) => [`p${i}`, { type: 'string' }]),
    );
    expect(
      jsonSchemaObjectSchema.safeParse({ type: 'object', properties: many })
        .success,
    ).toBe(false);
  });
});

describe('LLM-first CV projection', () => {
  it('preserves long experience descriptions in the review draft', async (): Promise<void> => {
    const experienceDetail = [
      ...Array<string>(7).fill(
        'Built and maintained automated checks. '.repeat(40).trim(),
      ),
      'Reduced review time by 20%.',
    ];
    const source = {
      ...extracted,
      blocks: [
        ...extracted.blocks,
        ...experienceDetail.map(
          (text): ExtractedDocument['blocks'][number] => ({
            text,
            kind: 'line',
          }),
        ),
      ],
    };
    const inference = client(
      (pass: string): Record<string, JsonValue> =>
        pass === 'employment'
          ? { experience: [{ ...output.experience[0], experienceDetail }] }
          : section(pass),
    );
    const snapshot = await inference.getSettingsSnapshot();
    const resolvedModel = { ...snapshot.resolvedModel, contextLength: 16_000 };
    inference.getSettingsSnapshot.mockResolvedValueOnce({
      ...snapshot,
      resolvedModel,
    });
    const { draft } = await interpretFullCv(
      source,
      inference,
      new AbortController().signal,
    );

    expect(cvDraftSchema.parse(draft).experiences[0].description.value).toBe(
      experienceDetail.join('\n'),
    );
  });

  it('drafts a personal summary and retains named project technologies as deduplicated skills', async () => {
    const source = {
      ...extracted,
      blocks: [
        {
          text: 'ROS 2 and NVIDIA Isaac research-lab exposure; Fusion 360 CAD modelling.',
          kind: 'line' as const,
        },
        {
          text: 'Temperature monitoring: Arduino, DS18B20, AMG8833, LCD and LED.',
          kind: 'line' as const,
        },
      ],
    };
    const inference = client((pass: string) => {
      if (pass === 'personal')
        return {
          ...section(pass),
          summary:
            'Robotics-focused engineer with hands-on project experience.',
          inferences: [],
        };
      if (pass === 'skills-projects')
        return {
          ...section(pass),
          skills: [
            { skillName: 'ROS 2', extraInformation: [] },
            { skillName: 'NVIDIA Isaac', extraInformation: [] },
            { skillName: 'Fusion 360', extraInformation: [] },
            { skillName: 'Arduino', extraInformation: [] },
          ],
          projects: [
            {
              name: 'Temperature monitoring',
              description: [],
              technologies: ['Arduino', 'DS18B20', 'AMG8833', 'LCD', 'LED'],
            },
          ],
        };
      return section(pass);
    });
    const { draft } = await interpretFullCv(
      source,
      inference,
      new AbortController().signal,
    );
    expect(draft.profile.summary).toMatchObject({
      status: 'needs_review',
      reasons: ['model_generated_summary'],
      evidence: null,
    });
    expect(draft.extras.skills.map((skill) => skill.value)).toEqual([
      'ROS 2',
      'NVIDIA Isaac',
      'Fusion 360',
      'Arduino',
      'DS18B20',
      'AMG8833',
      'LCD',
      'LED',
    ]);
    expect(draft.details?.projects[0].technologies).toEqual([
      'Arduino',
      'DS18B20',
      'AMG8833',
      'LCD',
      'LED',
    ]);
    expect(
      draft.extras.skills.find((skill) => skill.value === 'DS18B20')?.status,
    ).toBe('detected');
    expect(
      draft.extras.skills.find((skill) => skill.value === 'ROS 2')?.status,
    ).toBe('detected');
  });

  it('rejects a failing later pass instead of returning a partial assembled draft', async () => {
    const inference = client((pass: string) =>
      pass === 'education' ? { invalid: true } : section(pass),
    );
    await expect(
      interpretFullCv(extracted, inference, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(inference.generate).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['personal', { ...section('personal'), unexpected: 'extra' }, 1],
    ['employment', {}, 2],
    [
      'education',
      { education: [{ ...output.education[0], qualifications: [3] }] },
      3,
    ],
    [
      'skills-projects',
      {
        skills: Array.from({ length: 51 }, () => output.skills[0]),
        projects: [],
      },
      4,
    ],
  ])(
    'rejects an invalid %s section after one corrective retry',
    async (pass, invalid, calls) => {
      const inference = client((name: string) =>
        name === pass ? invalid : section(name),
      );
      await expect(
        interpretFullCv(extracted, inference, new AbortController().signal),
      ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
      expect(inference.generate).toHaveBeenCalledTimes(calls + 1);
      const request = inference.generate.mock.calls[calls - 1][0];
      if (request.responseFormat?.type !== 'json_schema')
        throw new Error('Missing section schema');
      expect(
        validateAgainstJsonSchema(invalid, request.responseFormat.schema).ok,
      ).toBe(false);
    },
  );

  it('repairs contact issues without including evidence mismatches in the repair', async () => {
    const inference = client();
    const generate = inference.generate.getMockImplementation();
    assert(generate);

    inference.generate.mockImplementationOnce(async (request) => ({
      ...(await generate(request)),
      output: {
        ...section('personal'),
        email: 'LinkedIn Email Portfolio',
        inferences: [
          {
            ...output.inferences[0],
            evidence: '[paragraph 99] Cardiff University',
          },
        ],
      },
    }));

    const { draft } = await interpretFullCv(
      extracted,
      inference,
      new AbortController().signal,
    );
    expect(inference.generate).toHaveBeenCalledTimes(5);

    const [first, repair] = inference.generate.mock.calls.map(
      ([request]) => request,
    );
    expect(first.messages).toHaveLength(2);
    expect(repair.messages).toHaveLength(4);
    expect(repair.messages[2]).toMatchObject({ role: 'assistant' });
    expect(repair.messages[2].content).toContain('LinkedIn Email Portfolio');
    expect(repair.messages[3].content).toContain('email');
    expect(repair.messages[3].content).not.toContain('inferences.0.evidence');
    assert(first.limits?.timeoutMs && repair.limits?.timeoutMs);
    expect(repair.limits.timeoutMs).toBeLessThanOrEqual(first.limits.timeoutMs);
    expect(draft.extras.email.value).toBe(output.email);
  });

  it('repairs a schema failure before validating personal details', async () => {
    const inference = client();
    const generate = inference.generate.getMockImplementation();
    assert(generate);

    inference.generate.mockImplementationOnce(async (request) => ({
      ...(await generate(request)),
      output: { ...section('personal'), summary: [] },
    }));

    const { draft } = await interpretFullCv(
      extracted,
      inference,
      new AbortController().signal,
    );

    expect(inference.generate).toHaveBeenCalledTimes(5);
    expect(inference.generate.mock.calls[1][0].messages[3].content).toContain(
      '"stage":"schema","field":"summary"',
    );
    expect(draft.profile.summary.value).toBe(output.summary);
  });

  it('reports the final validation stage and field after the repair is exhausted', async () => {
    const inference = client((pass: string) =>
      pass === 'personal'
        ? { ...section(pass), email: 'LinkedIn Email Portfolio' }
        : section(pass),
    );
    await expect(
      interpretFullCv(extracted, inference, new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      validationFailure: { pass: 'personal', stage: 'content', field: 'email' },
    });
    expect(inference.generate).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['Feb 2018 – Nov 2021', '2018-02', '2021-11'],
    ['Apr – Aug 2019', '2019-04', '2019-08'],
    ['Oct 2017 – Mar 2020', '2017-10', '2020-03'],
    ['2020 – 2023', '2020', '2023'],
    ['Jul 2022 – Present', '2022-07', null],
    ['15 Feb 2018 – 20 Nov 2021', '2018-02-15', '2021-11-20'],
    ['no dates stated', null, null],
  ])(
    'preserves proposed date precision in review candidates for %s',
    async (source, startDate, endDate) => {
      const inference = client((pass: string) => {
        if (pass === 'employment') {
          return {
            experience: [{ ...output.experience[0], startDate, endDate }],
          };
        }

        if (pass === 'education') {
          return {
            education: [{ ...output.education[0], startDate, endDate }],
          };
        }

        return section(pass);
      });

      const { draft } = await interpretFullCv(
        {
          ...extracted,
          blocks: [...extracted.blocks, { kind: 'line', text: source }],
        },
        inference,
        new AbortController().signal,
      );
      expect(inference.generate).toHaveBeenCalledTimes(4);

      for (const entry of draft.experiences.slice(0, 2)) {
        expect(entry.startDate.value).toBe(startDate);
        expect(entry.endDate.value).toBe(endDate);

        if (startDate !== null) {
          expect(entry.startDate.status).toBe('needs_review');
        }

        if (endDate !== null) {
          expect(entry.endDate.status).toBe('needs_review');
        }
      }

      for (const [request] of inference.generate.mock.calls.slice(1, 3)) {
        expect(request.messages[0].content).toContain(
          source === 'no dates stated'
            ? 'no dates stated ->'
            : `"${source}" ->`,
        );
        expect(request.messages[0].content).not.toContain('dates as written');
      }
    },
  );

  it.each([
    ['employment', 'experience', 'Apr', '2021-11', 'startDate'],
    ['employment', 'experience', '2020-15', '2021-11', 'startDate'],
    ['employment', 'experience', '2020-06', '2019-08', 'endDate'],
    ['education', 'education', '2019-02-29', '2021', 'startDate'],
    ['education', 'education', '2020', 'present', 'endDate'],
    ['education', 'education', '2023', '2020', 'endDate'],
  ])(
    'repairs invalid dates in %s: %s %s–%s',
    async (pass, key, startDate, endDate, field) => {
      const inference = client();
      const generate = inference.generate.getMockImplementation();
      assert(generate);

      let invalidSent = false;
      inference.generate.mockImplementation(async (request) => {
        const result = await generate(request);

        if (!invalidSent && request.messages[0].content.includes(`/${pass}.`)) {
          invalidSent = true;
          return {
            ...result,
            output: {
              [key]: [
                {
                  ...(pass === 'employment'
                    ? output.experience[0]
                    : output.education[0]),
                  startDate,
                  endDate,
                },
              ],
            },
          };
        }
        return result;
      });

      await interpretFullCv(extracted, inference, new AbortController().signal);
      expect(inference.generate).toHaveBeenCalledTimes(5);

      const repairCall = inference.generate.mock.calls.find(
        ([request]) => request.messages.length === 4,
      );
      assert(repairCall);

      const [repair] = repairCall;
      expect(repair.messages[3].content).toContain(`${key}.0.${field}`);
      expect(repair.messages[2].content).toContain(startDate);
    },
  );

  it('bounds date repair and reports the final invalid field', async () => {
    const inference = client((pass: string) =>
      pass === 'employment'
        ? { experience: [{ ...output.experience[0], startDate: 'Apr' }] }
        : section(pass),
    );
    await expect(
      interpretFullCv(extracted, inference, new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      validationFailure: {
        pass: 'employment',
        stage: 'content',
        field: 'experience.0.startDate',
      },
    });
    expect(inference.generate).toHaveBeenCalledTimes(3);
  });

  it('merges only each pass’s owned fields and combines duplicate skill context', async () => {
    const inference = client((pass: string) =>
      pass === 'skills-projects'
        ? {
            skills: [
              { skillName: 'Arduino', extraInformation: ['embedded work'] },
              { skillName: ' arduino ', extraInformation: ['project work'] },
            ],
            projects: output.projects,
          }
        : section(pass),
    );
    const { draft } = await interpretFullCv(
      extracted,
      inference,
      new AbortController().signal,
    );
    expect(draft.profile.displayName.value).toBe('Alex Morgan');
    expect(
      draft.experiences.map((entry) => entry.roleTitle.value),
    ).not.toContain('Unrelated job');
    expect(
      draft.experiences.map((entry) => entry.organisation.value),
    ).not.toContain('Unrelated school');
    expect(draft.extras.skills.map((skill) => skill.value)).toEqual([
      'Arduino',
    ]);
    expect(draft.details?.skills).toEqual([['embedded work', 'project work']]);
    expect(draft.details?.projects).toEqual([
      { description: [], technologies: ['Arduino'] },
    ]);
  });

  it('uses four focused requests and all source blocks, preserving dates and details', async () => {
    const inference = client();
    const { draft, diagnostics } = await interpretFullCv(
      extracted,
      inference,
      new AbortController().signal,
    );
    expect(inference.generate).toHaveBeenCalledTimes(4);
    const request = inference.generate.mock.calls[0][0];
    for (const [index, pass] of [
      'personal',
      'employment',
      'education',
      'skills-projects',
    ].entries()) {
      const call = inference.generate.mock.calls[index][0];
      expect(call.messages[0].content).toContain(`${FULL_CV_VERSION}/${pass}`);
      expect(call.messages[1].content).toContain(lines[25]);
      if (call.responseFormat?.type !== 'json_schema')
        throw new Error('Missing section schema');
      const schema = call.responseFormat.schema;
      expect(jsonSchemaObjectSchema.safeParse(schema).success).toBe(true);
      expect(Object.keys(schema.properties)).toEqual(
        [
          ['name', 'email', 'phoneNumber', 'location', 'summary', 'inferences'],
          ['experience'],
          ['education'],
          ['skills', 'projects'],
        ][index],
      );
      expect(validateAgainstJsonSchema(section(pass), schema).ok).toBe(true);
      expect(validateAgainstJsonSchema(output, schema).ok).toBe(false);
    }
    expect(request.toolNames).toEqual([]);
    expect(request.thinking).toBe(false);
    expect(
      request.responseFormat?.type === 'json_schema' &&
        request.responseFormat.schema,
    ).not.toEqual(fullCvSchema);
    expect(draft.parserVersion).toBe(FULL_CV_VERSION);
    expect(draft.profile.summary.value).toBe(lines[4]);
    expect(draft.profile.summary).toMatchObject({
      status: 'needs_review',
      reasons: ['model_generated_summary'],
      evidence: null,
    });
    expect(draft.experiences.map((e) => e.startDate.value)).toEqual([
      '2025-06',
      '2022',
      '2026',
      '2020',
      null,
    ]);
    expect(draft.experiences[3].organisation.value).toBe(
      'University of Bristol',
    );
    expect(draft.experiences[3].startDate.status).toBe('needs_review');
    expect(draft.details?.education[1]).toEqual(['BSc Mathematics']);
    expect(draft.details?.projects[0].technologies).toEqual(['Arduino']);
    expect(draft.extras.skills.map((skill) => skill.value)).toEqual([
      'Fusion 360',
      'Arduino',
    ]);
    expect(draft.details?.inferences[0].field).toBe('currentStage');
    expect(draft.profile.currentStage.value).toBeNull();
    expect(diagnostics.modelStatus).toBe('succeeded');
  });
  it('keeps the offline CV provider compatible with all four section schemas', async () => {
    const inference = client();
    await interpretFullCv(extracted, inference, new AbortController().signal);
    const provider = new MockProvider();
    for (const [request] of inference.generate.mock.calls) {
      const result = await provider.generate(
        { ...request, modelId: MOCK_MODELS.cv },
        { signal: new AbortController().signal, onDelta: () => {} },
      );
      expect(result.status).toBe('completed');
      if (
        result.status !== 'completed' ||
        request.responseFormat?.type !== 'json_schema'
      )
        continue;
      expect(
        validateAgainstJsonSchema(
          result.output as JsonValue,
          request.responseFormat.schema,
        ).ok,
      ).toBe(true);
    }
  });
  it.each([
    ['"[paragraph 1] Mechanical & Electrical Engineering Student"', 1],
    ['[paragraph 99] Mechanical & Electrical Engineering Student', 1],
    ['“[paragraph 1] Mechanical & Electrical Engineering Student”', 1],
    ['"[paragraph 1]"', 0],
    ['[paragraph 1]', 0],
    ['"[paragraph 1] Invented qualification"', 0],
  ])(
    'records confidence without an evidence-only retry or failure: %s',
    async (evidence, confidenceScore) => {
      const source: ExtractedDocument = {
        ...extracted,
        blocks: [
          {
            kind: 'paragraph',
            paragraph: 1,
            text: 'Mechanical & Electrical Engineering Student',
          },
          ...extracted.blocks,
        ],
      };
      const inference = client((pass: string) =>
        pass === 'personal'
          ? {
              ...section(pass),
              inferences: [{ ...output.inferences[0], evidence }],
            }
          : section(pass),
      );
      const run = interpretFullCv(
        source,
        inference,
        new AbortController().signal,
      );
      const { draft } = await run;

      expect(draft.details?.inferences[0]).toMatchObject({
        evidence,
        confidenceScore,
      });

      expect(inference.generate).toHaveBeenCalledTimes(4);
    },
  );
  it('fails visibly on unavailable model, unsupported values, cancelled and oversize', async () => {
    await expect(
      interpretFullCv(extracted, undefined, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    await expect(
      interpretFullCv(
        extracted,
        client((pass: string) =>
          pass === 'personal'
            ? { ...section(pass), email: 'invalid' }
            : section(pass),
        ),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      interpretFullCv(extracted, client(), aborted.signal),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    await expect(
      interpretFullCv(
        { ...extracted, blocks: [{ text: 'x'.repeat(20000), kind: 'line' }] },
        client(),
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_LIMIT' });
    expect(CvModelError).toBeDefined();
  });
  it('stops before another pass when the shared deadline has expired', async () => {
    const inference = client();
    await expect(
      interpretFullCv(
        extracted,
        inference,
        new AbortController().signal,
        Date.now() - 1,
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(inference.generate).not.toHaveBeenCalled();
  });

  it('honours cancellation before repairing invalid output', async () => {
    const controller = new AbortController();
    const inference = client({ ...section('personal'), email: 'invalid' });
    const generate = inference.generate.getMockImplementation();
    assert(generate);

    inference.generate.mockImplementationOnce(async (request) => {
      const result = await generate(request);
      controller.abort();
      return result;
    });

    await expect(
      interpretFullCv(extracted, inference, controller.signal),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(inference.generate).toHaveBeenCalledOnce();
  });

  it('does not repair a response received after the shared deadline', async () => {
    vi.useFakeTimers();
    try {
      const deadlineAt = Date.now() + 1_000;
      const inference = client({ ...section('personal'), email: 'invalid' });
      const generate = inference.generate.getMockImplementation();
      assert(generate);

      inference.generate.mockImplementationOnce(async (request) => {
        const result = await generate(request);
        vi.setSystemTime(deadlineAt);
        return result;
      });

      await expect(
        interpretFullCv(
          extracted,
          inference,
          new AbortController().signal,
          deadlineAt,
        ),
      ).rejects.toMatchObject({ code: 'TIMEOUT' });
      expect(inference.generate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['INVALID_RESPONSE', 'INVALID_SCHEMA'] as const)(
    'does not repair an inference-level %s failure',
    async (code) => {
      const inference = client();
      inference.generate.mockResolvedValueOnce({
        requestId: crypto.randomUUID(),
        providerId: 'mock',
        modelId: 'mock-cv',
        status: 'failed',
        output: null,
        toolCalls: [],
        usage: null,
        error: { code, message: 'Structured output rejected.' },
      });

      await expect(
        interpretFullCv(extracted, inference, new AbortController().signal),
      ).rejects.toMatchObject({ code });
      expect(inference.generate).toHaveBeenCalledOnce();
    },
  );

  it('cancels the full operation during a later pass', async () => {
    const controller = new AbortController();
    const inference = client();
    const generate = inference.generate.getMockImplementation()!;
    inference.generate.mockImplementation(async (request) => {
      const result = await generate(request);
      if (request.messages[0].content.includes('/employment.'))
        controller.abort();
      return result;
    });
    await expect(
      interpretFullCv(extracted, inference, controller.signal),
    ).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(inference.generate).toHaveBeenCalledTimes(2);
  });

  it('times out a CV parse after 180 seconds', async () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-llm-timeout-'));
    try {
      const storage = openStorage(dir);
      try {
        const documentId = crypto.randomUUID();
        storage.db
          .prepare(
            'INSERT INTO documents (id, profile_id, category, original_name, media_type, relative_path, sha256, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(
            documentId,
            'local',
            'cv',
            'fixture.pdf',
            'application/pdf',
            `originals/${documentId}.pdf`,
            'a'.repeat(64),
            42,
            new Date().toISOString(),
          );
        const inference = client();
        inference.generate.mockImplementation(
          async (request) =>
            new Promise((resolve) => {
              request.execution.signal?.addEventListener(
                'abort',
                () =>
                  resolve({
                    requestId: crypto.randomUUID(),
                    providerId: 'mock',
                    modelId: 'mock-cv',
                    status: 'cancelled',
                    output: null,
                    toolCalls: [],
                    usage: null,
                  }),
                { once: true },
              );
            }),
        );
        const repo = new CvImportsRepository(storage.db);
        const service = new CvImportsService(
          repo,
          {
            getCv: () => ({ sha256: 'a'.repeat(64) }) as never,
            extract: async () => extracted,
          },
          inference,
        );
        const item = service.start(documentId);
        await vi.advanceTimersByTimeAsync(0);
        expect(inference.generate).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(179_999);
        expect(service.get(item.id).status).toBe('processing');
        await vi.advanceTimersByTimeAsync(1);
        expect(service.get(item.id)).toMatchObject({
          status: 'failed',
          diagnostics: { errorCode: 'TIMEOUT' },
        });
      } finally {
        storage.close();
      }
    } finally {
      vi.useRealTimers();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('keeps legacy draft through failed reparse, duplicate start, cancellation and restart; only successful retry replaces it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-llm-first-'));
    try {
      let storage = openStorage(dir);
      const documentId = crypto.randomUUID();
      storage.db
        .prepare(
          'INSERT INTO documents (id, profile_id, category, original_name, media_type, relative_path, sha256, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          documentId,
          'local',
          'cv',
          'fixture.pdf',
          'application/pdf',
          `originals/${documentId}.pdf`,
          'a'.repeat(64),
          42,
          new Date().toISOString(),
        );
      const original = { id: documentId, sha256: 'a'.repeat(64) };
      const reader = {
        getCv: (id: string) => (id === documentId ? (original as never) : null),
        extract: vi.fn(async () => extracted),
      };
      const legacySpy = vi.spyOn(legacyParser, 'parseCv');
      let inference = client((pass: string) =>
        pass === 'personal'
          ? {
              ...section(pass),
              email: 'invalid',
            }
          : section(pass),
      );
      let repo = new CvImportsRepository(storage.db);
      let service = new CvImportsService(repo, reader, inference);
      const first = service.start(documentId);
      expect(service.start(documentId).id).toBe(first.id);
      const settled = async () => {
        for (let i = 0; i < 100; i++) {
          const item = service.get(first.id);
          if (item.status !== 'processing') return item;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error('CV operation did not settle');
      };
      expect((await settled()).diagnostics).toMatchObject({
        errorCode: 'INVALID_RESPONSE',
        validationFailure: {
          pass: 'personal',
          stage: 'content',
          field: 'email',
        },
      });
      expect(legacySpy).not.toHaveBeenCalled();
      const legacy = parseCv(extracted).draft;
      legacySpy.mockClear();
      repo.update({ ...service.get(first.id), draft: legacy, status: 'ready' });
      service.retry(first.id);
      expect((await settled()).draft?.parserVersion).toBe('cv-v1');
      expect(service.get(first.id).status).toBe('failed');
      storage.close();
      storage = openStorage(dir);
      repo = new CvImportsRepository(storage.db);
      inference = client();
      service = new CvImportsService(repo, reader, inference);
      expect(service.get(first.id).draft?.parserVersion).toBe('cv-v1');
      expect(service.get(first.id).diagnostics.validationFailure).toMatchObject(
        {
          pass: 'personal',
          stage: 'content',
          field: 'email',
        },
      );
      service.retry(first.id);
      const fresh = await settled();
      expect(fresh.diagnostics.validationFailure).toBeUndefined();
      expect(fresh.draft?.parserVersion).toBe(FULL_CV_VERSION);
      expect(fresh.draft?.modelProvenance?.providerId).toBe('mock');
      expect(
        repo.get(first.id)?.draft?.details?.inferences[0].confidenceScore,
      ).toBe(1);
      expect(reader.extract).toHaveBeenCalledTimes(3);
      expect(legacySpy).not.toHaveBeenCalled();
      legacySpy.mockRestore();
      storage.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
