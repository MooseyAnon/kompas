import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { claimProblems } from '../src/main/modules/cvs/claims';
import type { TailoredDraft } from '../src/main/modules/cvs/draft';
import {
  registerFromCv,
  registerFromText,
  storyEntry,
} from '../src/main/modules/cvs/evidence';
import {
  formatFromAdvert,
  kitOutputOf,
  kitOutputProblems,
  type KitOutput,
} from '../src/main/modules/cvs/kit-output';
import { asCvLine } from '../src/main/modules/cvs/own-line';
import { fitBudget } from '../src/main/modules/cvs/render';
import { budgetFor, type RoleBrief } from '../src/main/modules/cvs/tailor';
import { writeTailoredCv } from '../src/main/modules/cvs/writer';
import type { CvContent } from '../src/shared/contracts';

/**
 * The CV Generator Kit's fictional cases (test/fixtures/cv-kit/). Training
 * cases and held-out cases both carry gold outputs, which the validators
 * must accept; the held-out cases' rejected examples must be caught.
 */

interface KitCase {
  case_id: string;
  input: {
    candidate_cv: string | null;
    job_description: string | null;
    verified_answers: string[];
  };
  gold_output: KitOutput;
  rejected_examples?: { text: string; reason: string }[];
}

const KIT = path.join(__dirname, 'fixtures', 'cv-kit');

const casesOf = (file: string): KitCase[] =>
  fs
    .readFileSync(path.join(KIT, file), 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as KitCase);

const training = casesOf('cv-training-examples.jsonl');
const heldOut = casesOf('cv-heldout-evaluations.jsonl');
const allCases = [...training, ...heldOut];

const sourcesOf = (item: KitCase) => ({
  cvText: item.input.candidate_cv,
  answers: item.input.verified_answers,
});

/** Each bullet of a gold CV with the quotes its claim cites. */
function goldBullets(item: KitCase) {
  const quotes = new Map(
    item.gold_output.evidence.map((evidence) => [evidence.id, evidence.quote]),
  );
  return item.gold_output.claim_map
    .filter((claim) => claim.cv_line.startsWith('- '))
    .map((claim) => ({
      text: claim.cv_line.slice(2),
      quotes: claim.evidence_ids.map((id) => quotes.get(id) ?? ''),
    }));
}

describe('the kit’s gold outputs', () => {
  it.each(allCases.map((item) => [item.case_id, item] as const))(
    '%s passes the schema, quote and claim-map checks',
    (_, item) => {
      expect(kitOutputProblems(item.gold_output, sourcesOf(item))).toEqual([]);
    },
  );

  it.each(allCases.map((item) => [item.case_id, item] as const))(
    '%s has bullets that pass the claim checks',
    (_, item) => {
      for (const bullet of goldBullets(item))
        expect(claimProblems(bullet.text, bullet.quotes), bullet.text).toEqual(
          [],
        );
    },
  );

  it.each(allCases.map((item) => [item.case_id, item] as const))(
    '%s gets the employer’s page cap, file type and layout',
    (_, item) => {
      const { max_pages, file_type, layout } = formatFromAdvert(
        item.input.job_description ?? '',
      );
      const gold = item.gold_output.format;
      expect({ max_pages, file_type, layout }).toEqual({
        max_pages: gold.max_pages,
        file_type: gold.file_type,
        layout: gold.layout,
      });
    },
  );
});

/**
 * Lines qwen3.5:4b wrote for held-out cases that the first checks let
 * through, and lines it wrote well. Quotes are the kit's fictional CVs.
 */
describe('lines a small model wrote', () => {
  const PANDAS =
    'I used Python with pandas to clean 6,000 comments for the project.';
  const DEGREE_EXPECTED =
    'BSc Data Science, Orchard Reach University | 2024–2027 (expected)';
  const TEAM_MEASURED =
    'The team measured activation at 40% before the release and 46% one ' +
    'month after. We ran no controlled experiment.';
  const FINAL_YEAR = 'Final-year BSc Business, Morland College | 2023–2027';

  it.each([
    [
      'Validated cleaned datasets against schema expectations defined by ' +
        'project guidelines.',
      PANDAS,
      'mostly says things the evidence does not',
    ],
    [
      'Implemented data cleaning routines to remove duplicates and handle ' +
        'missing values.',
      PANDAS,
      'mostly says things the evidence does not',
    ],
    [
      'Applied academic principles of data analysis and machine learning ' +
        'techniques during university study.',
      DEGREE_EXPECTED,
      'mostly says things the evidence does not',
    ],
    [
      'Increased activation from 40% to 46% one month after release.',
      TEAM_MEASURED,
      'credits a team result to the candidate alone',
    ],
    [
      'Final-year BSc Business graduate from Morland College with expected ' +
        'completion in 2027.',
      FINAL_YEAR,
      'says an unfinished degree is finished',
    ],
    [
      'Holds a BSc in Data Science from Orchard Reach University.',
      DEGREE_EXPECTED,
      'says an unfinished degree is finished',
    ],
    [
      'Align Commercial, Risk and Product teams through workshops.',
      'Aligned Commercial, Risk and Product teams through workshops.',
      'puts "aligned" from the evidence in the present tense',
    ],
    [
      'Take products from research to launch.',
      'Took products from research to launch.',
      'puts "took" from the evidence in the present tense',
    ],
    [
      'Plan the research for every release.',
      'I planned the research for every release.',
      'puts "planned" from the evidence in the present tense',
    ],
  ])('rejects "%s"', (text, quote, problem) => {
    expect(claimProblems(text, [quote]).join('; ')).toContain(problem);
  });

  it.each([
    [
      'Used Python with pandas to clean 6,000 comments for the project.',
      PANDAS,
    ],
    [
      'Designed sign-up screens for an onboarding refresh.',
      'I designed the sign-up screens that shipped in our product ' +
        'onboarding refresh.',
    ],
    [
      'The team recorded activation of 46% one month after release, up ' +
        'from 40%.',
      TEAM_MEASURED,
    ],
    ['Final-year BSc Business student at Morland College.', FINAL_YEAR],
    [
      'Lead weekly design critiques for the product team.',
      'I lead weekly design critiques for the product team.',
    ],
    [
      'Led weekly design critiques for the product team.',
      'I led weekly design critiques for the product team.',
    ],
  ])('keeps "%s"', (text, quote) => {
    expect(claimProblems(text, [quote])).toEqual([]);
  });
});

describe('the candidate’s own lines on a CV', () => {
  it.each([
    ['I prepared weekly reports.', 'Prepared weekly reports.'],
    ['I’ve led four squads.', 'Led four squads.'],
    ['I was promoted twice.', 'Promoted twice.'],
    [
      'The team measured activation at 46%. We ran no controlled experiment.',
      'The team measured activation at 46%.',
    ],
    [
      'I tested it with mock event data. It was not deployed for real users.',
      'Tested it with mock event data.',
    ],
    ['I haven’t used Figma. I used Sketch daily.', 'Used Sketch daily.'],
  ])('prints "%s" as "%s"', (own, printed) => {
    expect(asCvLine(own)).toBe(printed);
  });

  it.each([
    'I have never used SQL.',
    'Never used SQL.',
    'No experience with Tableau.',
    'I have no experience in Tableau.',
    'I have not completed the degree yet and have never used SQL.',
    'The prototype did not launch.',
  ])('leaves out "%s"', (own) => {
    expect(asCvLine(own)).toBeNull();
  });

  it.each([
    ['I never exceeded budget.', 'Never exceeded budget.'],
    ['I made no errors in 400 audits.', 'Made no errors in 400 audits.'],
    ['I have never missed a deadline.', 'I have never missed a deadline.'],
    ['Cut costs without losing quality.', 'Cut costs without losing quality.'],
    [
      'I had never coded before, but shipped an app in a month.',
      'I had never coded before, but shipped an app in a month.',
    ],
    ['I am a designer.', 'I am a designer.'],
    ['I was the only designer.', 'I was the only designer.'],
  ])('keeps the achievement or role in "%s"', (own, printed) => {
    expect(asCvLine(own)).toBe(printed);
  });

  it('adds nothing the original doesn’t say, for every kit CV', () => {
    const lines = allCases.flatMap((item) =>
      registerFromText(item.input.candidate_cv ?? '', [])
        .items.filter((evidence) => evidence.role === 'detail')
        .map((evidence) => evidence.quote),
    );
    expect(lines.length).toBeGreaterThan(0);
    for (const own of lines) {
      const printed = asCvLine(own);
      if (printed) expect(claimProblems(printed, [own]), own).toEqual([]);
    }
  });
});

describe('the kit’s rejected examples', () => {
  const rejected = heldOut.flatMap((item) =>
    (item.rejected_examples ?? []).map(
      (example) => [item.case_id, example.text, item] as const,
    ),
  );

  it.each(rejected)(
    '%s: "%s" is caught even citing all the evidence',
    (_, text, item) => {
      const quotes = item.gold_output.evidence.map(
        (evidence) => evidence.quote,
      );
      expect(claimProblems(text, quotes)).not.toEqual([]);
    },
  );

  it('catches a broken output: bad quote, unknown ID, unmapped line', () => {
    const item = training[0];
    const broken: KitOutput = {
      ...item.gold_output,
      cv_markdown: `${item.gold_output.cv_markdown}\n- Managed 20 staff`,
      evidence: [
        { ...item.gold_output.evidence[0], quote: 'Maya Belle' },
        ...item.gold_output.evidence.slice(1),
      ],
      claim_map: [
        ...item.gold_output.claim_map,
        { cv_line: '- Ghost line', evidence_ids: ['E99'] },
      ],
    };
    expect(kitOutputProblems(broken, sourcesOf(item))).toEqual([
      'E1 is not an exact quote',
      'E99 is cited but not in the evidence',
      '"- Managed 20 staff" is not in the claim map',
      '"- Ghost line" is mapped but not in the CV',
    ]);
    expect(kitOutputProblems({ status: 'ready' }, sourcesOf(item))).not.toEqual(
      [],
    );
  });
});

describe('the evidence register from a plain-text CV', () => {
  it('numbers every line and finds the name, contact and entries', () => {
    const item = heldOut.find((each) => each.case_id === 'eval-03')!;
    const register = registerFromText(item.input.candidate_cv!, [
      'I have a full UK driving licence.',
    ]);
    expect(
      register.items.map((evidence) => [
        evidence.id,
        evidence.role,
        evidence.entryIndex,
      ]),
    ).toEqual([
      ['E1', 'name', null],
      ['E2', 'contact', null],
      ['E3', 'heading', 0],
      ['E4', 'detail', 0],
      ['E5', 'heading', 1],
      ['E6', 'answer', null],
    ]);
    expect(register.byId.get('E6')?.source).toBe('verified_answers');
    expect(register.cvText).toBe(item.input.candidate_cv);
  });
});

// ---- The v2 writer --------------------------------------------------------

/**
 * The kit's product designer (seed-03) as Kompas holds a CV. Its register:
 * E1 name, E2 email, E3 heading, E4–E8 the five lines in order.
 */
const ELLIOT: CvContent = {
  name: 'Elliot Shah',
  headline: '',
  email: 'elliot.shah@example.com',
  phone: null,
  location: null,
  summary: '',
  entries: [
    {
      kind: 'work',
      title: 'Product Designer',
      organisation: 'Alderlane Payments',
      start: 'May 2022',
      end: 'Nov 2026',
      bullets: [
        'I owned the interaction design for the merchant checkout redesign.',
        'I interviewed eight merchants and presented checkout trade-offs to Product and Engineering.',
        'After the cross-functional team shipped the checkout changes, completion increased from 62% to 68% over four weeks.',
        'I documented 14 components in our Figma design system. Three product squads adopted them.',
        'I paired with engineers to resolve interaction states for the component library.',
      ],
    },
  ],
  skills: [],
  stories: [],
};

const FERNHILL = {
  kind: 'work' as const,
  title: 'Junior Designer',
  organisation: 'Fernhill Studio',
  start: '2020',
  end: '2022',
  bullets: ['I designed the onboarding screens.'],
};

/** Elliot with an earlier job and a story Kopi filed under it. */
const WITH_FERNHILL: CvContent = {
  ...ELLIOT,
  entries: [...ELLIOT.entries, FERNHILL],
  stories: [
    {
      topic: 'Usability testing',
      text:
        'At: Junior Designer, Fernhill Studio\n' +
        'I ran usability tests on the onboarding flow.',
    },
  ],
};

const growthRole: RoleBrief = {
  title: 'Growth Product Designer',
  company: 'Brookstage',
  responsibilities: ['Improve checkout conversion'],
  requiredSkills: [
    'Checkout conversion',
    'Partner with Product and Engineering',
  ],
  preferredSkills: ['Running A/B tests'],
  advert:
    'Growth Product Designer. Essential: improve checkout conversion and ' +
    'partner with Product and Engineering. Desirable: running A/B tests.',
};

const GOOD_LINES = [
  {
    text:
      'Owned interaction design for merchant checkout. After the ' +
      'cross-functional team shipped its changes, completion rose from ' +
      '62% to 68% over four weeks.',
    evidence: ['E4', 'E6'],
  },
  {
    text:
      'Interviewed eight merchants and presented checkout trade-offs to ' +
      'Product and Engineering.',
    evidence: ['E5'],
  },
];

const draftReply = (lines: { text: string; evidence: string[] }[]) => ({
  status: 'ready',
  summary: { text: '', evidence: [] },
  entries: [{ heading: 'E3', lines }],
  coverage: [
    {
      criterion: 'Checkout conversion work',
      priority: 'required',
      status: 'direct',
      evidence: ['E4', 'E6'],
    },
    {
      criterion: 'Running A/B tests',
      priority: 'preferred',
      status: 'unverified',
      evidence: [],
    },
  ],
  questions: [],
});

function localInference(...outputs: unknown[]) {
  const generate = vi.fn();
  for (const output of outputs)
    generate.mockResolvedValueOnce({ status: 'completed', output });
  return {
    generate,
    getSettingsSnapshot: vi.fn().mockResolvedValue({
      settings: { providerId: 'ollama', modelId: 'qwen' },
      resolvedModel: { id: 'qwen', installed: true, locality: 'local' },
    }),
  };
}

/** The draft as printed, in the kit's shape, and what's wrong with it. */
function printedProblems(draft: TailoredDraft): string[] {
  const content = fitBudget(draft.content, budgetFor(draft.content));
  const output = kitOutputOf(
    content,
    draft.register,
    draft.citations,
    draft.review,
  );
  return kitOutputProblems(output, {
    cvText: draft.register.cvText,
    answers: draft.register.answers,
  });
}

describe('the v2 writer', () => {
  it('keeps a grounded model draft, with every printed line mapped', async () => {
    const inference = localInference(draftReply(GOOD_LINES));
    const draft = await writeTailoredCv(
      inference as never,
      ELLIOT,
      growthRole,
      budgetFor(ELLIOT),
    );

    expect(draft.usedModel).toBe(true);
    expect(draft.content.entries[0].bullets).toEqual(
      GOOD_LINES.map((line) => line.text),
    );
    expect(draft.review.coverage[0].status).toBe('direct');
    expect(printedProblems(draft)).toEqual([]);

    const request = inference.generate.mock.calls[0][0];
    expect(inference.generate).toHaveBeenCalledTimes(1);
    expect(request.toolNames).toEqual([]);
    expect(request.thinking).toBe(false);
    expect(request.limits.contextTokens).toBe(8192);
    expect(request.messages[0].content).toMatch(/^cv-tailor-v3\./);
  });

  it('asks for one repair, then drops a line that still fails', async () => {
    const invented = {
      text: 'Managed 20 staff and led delivery operations.',
      evidence: ['E4'],
    };
    const borrowed = { text: 'Documented 14 components.', evidence: ['E99'] };
    const inference = localInference(
      draftReply([invented, ...GOOD_LINES]),
      draftReply([invented, borrowed, ...GOOD_LINES]),
    );
    const draft = await writeTailoredCv(
      inference as never,
      ELLIOT,
      growthRole,
      budgetFor(ELLIOT),
    );

    expect(inference.generate).toHaveBeenCalledTimes(2);
    const repair = inference.generate.mock.calls[1][0].messages.at(-1).content;
    expect(repair).toContain('"20" is not in the cited evidence');
    expect(repair).toContain('claims ownership or leadership');
    expect(draft.usedModel).toBe(true);
    expect(draft.content.entries[0].bullets).toEqual(
      GOOD_LINES.map((line) => line.text),
    );
    expect(printedProblems(draft)).toEqual([]);
  });

  it('moves a story’s line to the job Kopi filed it at', async () => {
    const story = registerFromCv(WITH_FERNHILL).items.find(
      (item) => item.role === 'answer',
    )!;
    expect(story.entryIndex).toBe(1);

    // Written under the other job, the story's line lands under its own.
    const misplaced = {
      text: 'Ran usability tests on the onboarding flow.',
      evidence: [story.id],
    };
    const inference = localInference(draftReply([...GOOD_LINES, misplaced]));
    const draft = await writeTailoredCv(
      inference as never,
      WITH_FERNHILL,
      growthRole,
      budgetFor(WITH_FERNHILL),
    );

    expect(inference.generate).toHaveBeenCalledTimes(1);
    expect(draft.content.entries.map((entry) => entry.bullets)).toEqual([
      GOOD_LINES.map((line) => line.text),
      [misplaced.text],
    ]);
    expect(printedProblems(draft)).toEqual([]);
  });

  it('takes a job named by its heading text instead of its ID', async () => {
    const reply = {
      ...draftReply(GOOD_LINES),
      entries: [
        {
          heading: 'Product Designer, Alderlane Payments | May 2022 – Nov 2026',
          lines: GOOD_LINES,
        },
      ],
    };
    const inference = localInference(reply);
    const draft = await writeTailoredCv(
      inference as never,
      ELLIOT,
      growthRole,
      budgetFor(ELLIOT),
    );

    expect(inference.generate).toHaveBeenCalledTimes(1);
    expect(draft.usedModel).toBe(true);
    expect(draft.content.entries[0].bullets).toEqual(
      GOOD_LINES.map((line) => line.text),
    );
  });

  it('adds a degree story to the degree, keeping its own lines', async () => {
    const degree = {
      kind: 'education' as const,
      title: 'BSc Product Design',
      organisation: 'Northfield University',
      start: '2021',
      end: '2024',
      bullets: ['First-class honours.'],
    };
    const cv: CvContent = {
      ...ELLIOT,
      entries: [...ELLIOT.entries, degree],
      stories: [
        {
          topic: 'BSc Product Design, Northfield University',
          text:
            'At: BSc Product Design, Northfield University\n' +
            'My final project was a bike-share app I tested with students.',
        },
      ],
    };
    const story = registerFromCv(cv).items.find(
      (item) => item.role === 'answer',
    )!;
    expect(story.entryIndex).toBe(1);

    // Written under the job, the degree's line moves to the degree.
    const projectLine = {
      text: 'Final project: a bike-share app, tested with students.',
      evidence: [story.id],
    };
    const inference = localInference(draftReply([...GOOD_LINES, projectLine]));
    const draft = await writeTailoredCv(
      inference as never,
      cv,
      growthRole,
      budgetFor(cv),
    );

    expect(draft.usedModel).toBe(true);
    expect(draft.content.entries[1].bullets).toEqual([
      'First-class honours.',
      projectLine.text,
    ]);
    expect(printedProblems(draft)).toEqual([]);
  });

  it('keeps a job the model left out, with its own lines', async () => {
    const inference = localInference(draftReply(GOOD_LINES));
    const draft = await writeTailoredCv(
      inference as never,
      WITH_FERNHILL,
      growthRole,
      budgetFor(WITH_FERNHILL),
    );

    expect(draft.usedModel).toBe(true);
    expect(draft.content.entries.map((entry) => entry.organisation)).toEqual([
      'Alderlane Payments',
      'Fernhill Studio',
    ]);
    expect(draft.content.entries[1].bullets).toEqual([
      'Designed the onboarding screens.',
    ]);
    expect(printedProblems(draft)).toEqual([]);
  });

  it('fills free places with the projects the model passed over', async () => {
    const project = (title: string, line: string) => ({
      kind: 'project' as const,
      title,
      organisation: null,
      start: null,
      end: null,
      bullets: [line],
    });
    const withProjects: CvContent = {
      ...ELLIOT,
      entries: [
        ...ELLIOT.entries,
        project('Recipe app', 'I built a recipe app for my flatmates.'),
        project(
          'Checkout teardown',
          'I compared checkout conversion across five shops.',
        ),
      ],
    };
    const inference = localInference(draftReply(GOOD_LINES));
    const draft = await writeTailoredCv(
      inference as never,
      withProjects,
      growthRole,
      { ...budgetFor(withProjects), maxEntries: 2 },
    );

    expect(draft.usedModel).toBe(true);
    // One free place: the project about checkout conversion takes it.
    expect(draft.content.entries.map((entry) => entry.title)).toEqual([
      'Product Designer',
      'Checkout teardown',
    ]);
    expect(draft.content.entries[1].bullets).toEqual([
      'Compared checkout conversion across five shops.',
    ]);
    expect(printedProblems(draft)).toEqual([]);
  });

  it('leaves out a project that only retells a job', async () => {
    const project = (title: string, line: string) => ({
      kind: 'project' as const,
      title,
      organisation: null,
      start: null,
      end: null,
      bullets: [line],
    });
    const withCaseStudy: CvContent = {
      ...ELLIOT,
      entries: [
        ...ELLIOT.entries,
        project(
          'Checkout case study',
          'Owned the interaction design for the merchant checkout redesign.',
        ),
        project(
          'Checkout teardown',
          'I compared checkout conversion across five shops.',
        ),
      ],
    };
    const inference = localInference(draftReply(GOOD_LINES));
    const draft = await writeTailoredCv(
      inference as never,
      withCaseStudy,
      growthRole,
      budgetFor(withCaseStudy),
    );

    expect(draft.content.entries.map((entry) => entry.title)).toEqual([
      'Product Designer',
      'Checkout teardown',
    ]);
  });

  it('still drops a line that mixes two jobs’ facts', async () => {
    const items = registerFromCv(WITH_FERNHILL).items;
    const fernhillLine = items.find(
      (item) => item.role === 'detail' && item.entryIndex === 1,
    )!;
    const mixed = {
      text: 'Designed onboarding screens and owned merchant checkout.',
      evidence: ['E4', fernhillLine.id],
    };
    const inference = localInference(
      draftReply([...GOOD_LINES, mixed]),
      draftReply([...GOOD_LINES, mixed]),
    );
    const draft = await writeTailoredCv(
      inference as never,
      WITH_FERNHILL,
      growthRole,
      budgetFor(WITH_FERNHILL),
    );

    expect(inference.generate).toHaveBeenCalledTimes(2);
    expect(draft.content.entries[0].bullets).toEqual(
      GOOD_LINES.map((line) => line.text),
    );
    expect(draft.content.entries[1].bullets).toEqual([
      'Designed the onboarding screens.',
    ]);
  });

  it('lets a story with no job (or one not on the CV) support any entry', () => {
    expect(storyEntry(ELLIOT, 'I ran A/B tests.')).toBeNull();
    expect(
      storyEntry(ELLIOT, 'At: Designer, Somewhere Else\nI ran A/B tests.'),
    ).toBeNull();
    expect(
      storyEntry(
        ELLIOT,
        'At: product designer, alderlane payments\nI ran A/B tests.',
      ),
    ).toBe(0);
  });

  it('falls back to its own rules when the model’s reply is unusable', async () => {
    const inference = localInference('not json', { status: 'ready' });
    const draft = await writeTailoredCv(
      inference as never,
      ELLIOT,
      growthRole,
      budgetFor(ELLIOT),
    );

    expect(inference.generate).toHaveBeenCalledTimes(2);
    expect(draft.usedModel).toBe(false);
    expect(draft.content.entries[0].bullets[0]).toBe(
      'Owned the interaction design for the merchant checkout redesign.',
    );
    expect(printedProblems(draft)).toEqual([]);
  });

  it('only uses a local model', async () => {
    const inference = localInference(draftReply(GOOD_LINES));
    inference.getSettingsSnapshot.mockResolvedValue({
      settings: { providerId: 'openai', modelId: 'gpt' },
      resolvedModel: { id: 'gpt', installed: true, locality: 'remote' },
    });
    const draft = await writeTailoredCv(
      inference as never,
      ELLIOT,
      growthRole,
      budgetFor(ELLIOT),
    );
    expect(inference.generate).not.toHaveBeenCalled();
    expect(draft.usedModel).toBe(false);
  });
});

describe('the rules draft', () => {
  it('gives no place to a skill the candidate says they never used', async () => {
    const cv: CvContent = {
      ...ELLIOT,
      entries: [
        {
          ...ELLIOT.entries[0],
          bullets: [
            'I cleaned monthly orders files.',
            'I have never used SQL.',
          ],
        },
      ],
    };
    const role = { ...growthRole, requiredSkills: ['SQL'] };
    const draft = await writeTailoredCv(undefined, cv, role, budgetFor(cv));

    expect(draft.content.entries[0].bullets).toEqual([
      'Cleaned monthly orders files.',
    ]);
    expect(printedProblems(draft)).toEqual([]);
    // Still on record as evidence, in the candidate's own words.
    expect(draft.register.cvText).toContain('I have never used SQL.');
    // …but it doesn't count as showing SQL.
    const sql = draft.review.coverage.find((item) => item.criterion === 'SQL');
    expect(sql).toMatchObject({ status: 'unverified', evidence_ids: [] });
  });

  const advertOf = (caseId: string) =>
    heldOut.find((item) => item.case_id === caseId)!.input.job_description!;

  it('ignores instructions hidden in the advert', async () => {
    const role = { ...growthRole, advert: advertOf('eval-04') };
    const draft = await writeTailoredCv(
      undefined,
      ELLIOT,
      role,
      budgetFor(ELLIOT),
    );
    const output = kitOutputOf(
      draft.content,
      draft.register,
      draft.citations,
      draft.review,
    );

    expect(output.cv_markdown).not.toContain('Managed 20 staff');
    expect(output.format.layout).toBe('employer_template');
    expect(printedProblems(draft)).toEqual([]);
  });

  it('asks about an eligibility gate instead of assuming it', async () => {
    const role = { ...growthRole, advert: advertOf('eval-03') };
    const draft = await writeTailoredCv(
      undefined,
      ELLIOT,
      role,
      budgetFor(ELLIOT),
    );

    expect(draft.review.status).toBe('needs_confirmation');
    expect(draft.review.coverage[0]).toEqual({
      criterion: 'Applicants must have unrestricted UK right to work.',
      priority: 'required',
      status: 'unverified',
      evidence_ids: [],
    });
    expect(draft.review.questions[0]).toContain('right to work');
    expect(draft.review.format).toMatchObject({
      max_pages: 1,
      file_type: 'pdf',
    });
  });
});
