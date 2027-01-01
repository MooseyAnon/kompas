// @vitest-environment jsdom
import { fakeLottie } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());

const { DISMISSED_REST_MS, ENTRANCE_MS, EXIT_MS, HUSHED_STAY_MS, SkillChat } =
  await import('../src/renderer/presentation/taste/skills/SkillChat');
const { answers, unasked, opener, kindOf, notShown } =
  await import('../src/renderer/presentation/taste/skills/skillTalk');

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let backend: ReturnType<typeof vi.fn>;
let skills: string[];

const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text),
  )!;

type ProfileEntry = {
  title: string;
  organisation: string | null;
  category?: string;
  description?: string;
};
let places: ProfileEntry[] = [];
/** The latest read CV's draft, or null for none. */
let cv: unknown = null;

beforeEach(() => {
  places = [];
  cv = null;
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  skills = ['Figma'];
  backend = vi.fn(
    async ({
      action,
      payload,
    }: {
      action: string;
      payload: Record<string, unknown>;
    }) => {
      const ok = (data: unknown) => ({ ok: true, data });
      if (action === 'skills.list') return ok({ names: skills });
      if (action === 'skills.replace') {
        skills = payload.names as string[];
        return ok({ names: skills });
      }
      if (action === 'experiences.create') return ok({ item: payload });
      if (action === 'list' && cv)
        return ok({ items: [{ id: 'cv1', status: 'ready' }] });
      if (action === 'get' && cv) return ok({ item: { id: 'cv1', draft: cv } });
      if (action === 'experiences.list')
        return ok({
          items: places.map((place, n) => ({
            id: `e${n}`,
            profileId: 'local',
            category: place.category ?? 'employment',
            roleTitle: place.title,
            organisation: place.organisation,
            startDate: null,
            endDate: null,
            description: place.description ?? '',
            verificationStatus: 'confirmed',
            sourceDocumentId: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          })),
        });
      return {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'x', correlationId: 'x' },
      };
    },
  );
  vi.stubGlobal('career', { request: backend });
  window.localStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the companion’s skill check-ins', () => {
  it('asks in our voice, and never twice', () => {
    expect(opener('CAD')).toBe('Hey, heard of CAD before? 👀');
    expect(opener('5+ years designing for fintech products')).toContain(
      'does this sound like you',
    );
    expect(unasked(['CAD', 'cad', 'Rust'])).toEqual(['CAD', 'Rust']);
  });

  it('pops up, learns a skill with a story, then moves on after a nope', async () => {
    const learned = vi.fn();
    await act(async () =>
      root.render(<SkillChat skills={['CAD', 'Rust']} onLearned={learned} />),
    );
    expect(container.textContent).toBe('');

    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Hey, heard of CAD before?');

    await act(async () => button('Yep').click());
    expect(container.textContent).toContain('How confident are you with CAD?');
    await act(async () => button('Could use it').click());
    expect(container.textContent).toContain('tell me about a time');
    await act(async () => button('Type it').click());
    // The question stays in view while typing, and there's a way back to
    // saying it out loud.
    expect(container.textContent).toContain('tell me about a time');
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Back: say it out loud instead"]',
        )!
        .click(),
    );
    expect(container.querySelector('textarea')).toBeNull();
    await act(async () => button('Type it').click());

    const box = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(box, 'Modelled a phone stand for a uni project');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send').click());

    expect(skills).toEqual(['Figma', 'CAD']);
    const story = backend.mock.calls.find(
      ([input]) => input.action === 'experiences.create',
    )![0].payload;
    expect(story).toMatchObject({
      category: 'other',
      roleTitle: 'CAD',
      description: 'Modelled a phone stand for a uni project',
    });
    expect(learned).toHaveBeenCalledWith('CAD');
    expect(answers().cad).toMatchObject({ heard: true, confidence: 'help' });

    // She hops into a hole to rest, then comes back with the next one;
    // "nope" moves on.
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.querySelector('.taste-chat[data-leaving]')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(container.textContent).toBe('');
    await act(async () => {
      vi.advanceTimersByTime(25_000);
    });
    expect(container.textContent).toContain('Hey, heard of Rust before?');
    await act(async () => button('Nope').click());
    expect(answers().rust).toMatchObject({ heard: false });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await act(async () => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(container.textContent).toBe('');
  });

  it('asks a few back to back after Generate CV, then finishes once', async () => {
    const learned = vi.fn();
    const finished = vi.fn();
    await act(async () =>
      root.render(
        <SkillChat
          skills={['CAD', 'Rust', 'Go']}
          eager
          limit={2}
          onLearned={learned}
          onFinished={finished}
        />,
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Hey, heard of CAD before?');

    await act(async () => button('Yep').click());
    await act(async () => button('Could use it').click());
    await act(async () => button('Type it').click());
    const box = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(box, 'Modelled a phone stand for a uni project');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send').click());
    expect(learned).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.taste-chat-sr-only')!.textContent).toBe(
      'Ooh love that ✨ One more thing for this CV…',
    );

    // Straight on to the next one: no hop into her hole, no rest.
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.querySelector('.taste-chat[data-leaving]')).toBeNull();
    expect(container.textContent).toContain('Hey, heard of Rust before?');
    expect(finished).not.toHaveBeenCalled();

    // Two asked: she's done, and doesn't get to Go.
    await act(async () => button('Nope').click());
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(finished).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain('Go');
  });

  it('closes only her bubble, then rests a minute if left closed', async () => {
    await act(async () => root.render(<SkillChat skills={['CAD', 'Rust']} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Hey, heard of CAD before?');
    const closeBubble = () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Close the bubble"]')!
        .click();
    const wake = () =>
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Hear the question again"]',
      );

    // ✕ closes the bubble; she stays, and tapping her brings it back.
    await act(async () => closeBubble());
    expect(container.querySelector('.taste-chat-bubble')).toBeNull();
    expect(container.querySelector('.taste-chat-buddy')).not.toBeNull();
    await act(async () => wake()!.click());
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.textContent).toContain('Hey, heard of CAD before?');
    expect(wake()).toBeNull();

    // Left closed, she hops off and stays away at least a minute.
    await act(async () => closeBubble());
    await act(async () => {
      vi.advanceTimersByTime(HUSHED_STAY_MS - 1000);
    });
    expect(container.querySelector('.taste-chat-buddy')).not.toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1000 + EXIT_MS + 30_000);
    });
    expect(container.textContent).toBe('');
    await act(async () => {
      vi.advanceTimersByTime(DISMISSED_REST_MS);
    });
    expect(container.textContent).toContain('heard of CAD');
  });

  it('knows a yes-or-no from a skill', () => {
    expect(kindOf('5+ years of product design experience')).toBe('years');
    expect(kindOf('Degree in HCI or similar')).toBe('credential');
    expect(kindOf('Right to work in the UK')).toBe('logistics');
    expect(kindOf('Figma')).toBe('skill');
    expect(kindOf('Experience leading a design system end to end')).toBe(
      'experience',
    );
  });

  it('thinks, types her line in, then shows the answers', async () => {
    await act(async () => root.render(<SkillChat skills={['Healthcare']} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    const line = 'Quick check 💼 have you worked in this?';
    const typed = () =>
      container.querySelector('.taste-chat-bubble p[aria-hidden]')
        ?.textContent ?? '';
    const answers = () => container.querySelector('.taste-chat-after')!;

    // Thinking: dots, with the whole line there for screen readers.
    expect(container.querySelector('.taste-chat-said-dots')).not.toBeNull();
    expect(container.querySelector('.taste-chat-sr-only')!.textContent).toBe(
      line,
    );
    expect(answers().hasAttribute('data-ready')).toBe(false);

    // She pops up out of her hole before she starts typing.
    await act(async () => {
      vi.advanceTimersByTime(ENTRANCE_MS + 650 + 20 * 5);
    });
    expect(line.startsWith(typed())).toBe(true);
    expect(typed().length).toBeLessThan(line.length);
    expect(answers().hasAttribute('data-ready')).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(20 * line.length);
    });
    expect(typed()).toBe(line);
    expect(answers().hasAttribute('data-ready')).toBe(true);
  });

  it('skips what the CV or profile already shows, but not facts', () => {
    const known =
      'product designer \n northwind pay \n led weekly design critiques ' +
      'and stakeholder communication \n figma \n right to work in the uk';
    expect(
      notShown(
        [
          'Figma',
          'Communication',
          'Usability testing',
          'Fintech experience',
          'Right to work in the UK',
        ],
        known,
      ),
    ).toEqual([
      'Usability testing',
      'Fintech experience',
      'Right to work in the UK',
    ]);
  });

  it('still asks about what the CV only says they haven’t done', () => {
    const known =
      'i have never used sql. \n no experience with tableau \n ' +
      'used figma daily, but never used sketch \n ' +
      'i never missed a deadline';
    expect(
      notShown(['SQL', 'Tableau', 'Figma', 'Sketch', 'Deadline'], known),
    ).toEqual(['SQL', 'Tableau', 'Sketch']);
  });

  it('never asks about a skill already in the profile', async () => {
    // Figma is one of their confirmed skills; CAD isn't.
    await act(async () => root.render(<SkillChat skills={['Figma', 'CAD']} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('heard of CAD');
    expect(container.textContent).not.toContain('Figma');
  });

  it('says which CV a follow-up question is for', async () => {
    await act(async () =>
      root.render(<SkillChat skills={['CAD']} cvFor="Trading 212" eager />),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.querySelector('.taste-chat-label')?.textContent).toBe(
      'For your Trading 212 CV ✍️',
    );
    expect(container.textContent).toContain('heard of CAD');
  });

  it('tells industries and soft skills from tools', () => {
    for (const domain of [
      'Fintech or a fast-paced startup',
      'Fintech experience',
      'Regulated Environment Experience',
      'B2C mobile products',
      'Agency background',
    ])
      expect(kindOf(domain), domain).toBe('domain');
    for (const soft of [
      'Communication',
      'Business acumen',
      'Ownership Mentality',
      'Cross-functional collaboration',
      'Solution-oriented mindset',
      'Systems thinking',
      'Product sense',
      'organisation',
    ])
      expect(kindOf(soft), soft).toBe('strength');
    for (const tool of [
      'Figma',
      'Miro',
      'Prototyping',
      'Usability testing',
      'Design systems',
      'WCAG compliance',
    ])
      expect(kindOf(tool), tool).toBe('skill');
    expect(kindOf('communication skills')).toBe('strength');
    expect(
      kindOf('Experience collaborating closely with engineers and PMs'),
    ).toBe('experience');
    expect(opener('Communication')).toBe(
      'Quick one 👀 is this one of your strengths?',
    );
  });

  it('asks whether they worked in an industry, then where', async () => {
    places = [{ title: 'Product Designer', organisation: 'Northwind Pay' }];
    const learned = vi.fn();
    await act(async () =>
      root.render(
        <SkillChat
          skills={['Fintech or a fast-paced startup']}
          onLearned={learned}
        />,
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('have you worked in this?');
    expect(container.textContent).toContain('Fintech or a fast-paced startup');
    expect(container.textContent).not.toContain('Know it, never used it');
    expect(
      backend.mock.calls.some(([input]) => input.action === 'skills.question'),
    ).toBe(false);

    await act(async () => button('Yes, I’ve worked in that').click());
    expect(container.textContent).toContain('where was that?');
    await act(async () => button('Product Designer, Northwind Pay').click());

    const fact = backend.mock.calls.find(
      ([input]) => input.action === 'experiences.create',
    )![0].payload;
    expect(fact.description).toBe(
      'At: Product Designer, Northwind Pay\n' +
        'Confirmed: Fintech or a fast-paced startup',
    );
    expect(learned).toHaveBeenCalledWith('Fintech or a fast-paced startup');
    expect(answers()['fintech or a fast-paced startup'].heard).toBe(true);
  });

  it('notes a “not yet” about an industry without asking where', async () => {
    places = [{ title: 'Product Designer', organisation: 'Northwind Pay' }];
    await act(async () => root.render(<SkillChat skills={['Healthcare']} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    await act(async () => button('Not yet').click());
    expect(container.textContent).not.toContain('where was that?');
    expect(container.textContent).toContain('No stress');
    expect(
      backend.mock.calls.some(
        ([input]) => input.action === 'experiences.create',
      ),
    ).toBe(false);
  });

  it('asks whether a soft skill is a strength, not confidence', async () => {
    await act(async () =>
      root.render(<SkillChat skills={['Communication']} />),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('is this one of your strengths?');
    expect(container.textContent).not.toContain('heard of');
    await act(async () => button('Yep, it’s a strength').click());
    expect(container.textContent).not.toContain('Know it, never used it');
    expect(container.textContent).toContain('a time you showed that');
  });

  it('asks a plain yes or no about years, then moves on', async () => {
    const learned = vi.fn();
    await act(async () =>
      root.render(
        <SkillChat
          skills={['5+ years of product design experience']}
          onLearned={learned}
        />,
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('do you have this much experience');
    expect(container.textContent).not.toContain('Know it, never used it');
    await act(async () => button('Yes').click());
    const fact = backend.mock.calls.find(
      ([input]) => input.action === 'experiences.create',
    )![0].payload;
    expect(fact.description).toBe(
      'Confirmed: 5+ years of product design experience',
    );
    expect(learned).toHaveBeenCalled();
    expect(container.textContent).toContain('Noted ✨');
  });

  it('asks what they did in a job their CV says little about', async () => {
    places = [
      { title: 'Barista', organisation: 'Fernhill Café' },
      {
        title: 'Design Intern',
        organisation: 'Northwind',
        description: 'Ran three user interviews.\nRedrew the sign-up flow.',
      },
    ];
    const learned = vi.fn();
    await act(async () =>
      root.render(
        <SkillChat skills={[]} asksAboutEntries onLearned={learned} />,
      ),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('looks a bit quiet on your CV');
    expect(container.textContent).toContain('Barista, Fernhill Café');
    expect(container.textContent).not.toContain('Northwind');

    await act(async () => button('Type it').click());
    const box = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(box, 'I trained two new starters on the till');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send').click());

    // Filed under that job straight away: no "where was this?", no skill.
    expect(container.textContent).not.toContain('where was this?');
    const story = backend.mock.calls.find(
      ([input]) => input.action === 'experiences.create',
    )![0].payload;
    expect(story.roleTitle).toBe('Barista, Fernhill Café');
    expect(story.description).toBe(
      'At: Barista, Fernhill Café\nI trained two new starters on the till',
    );
    expect(
      backend.mock.calls.some(([input]) => input.action === 'skills.replace'),
    ).toBe(false);
    expect(learned).toHaveBeenCalled();
  });

  it('asks about a thin degree first, in its own words', async () => {
    places = [
      { title: 'Barista', organisation: 'Fernhill Café' },
      {
        title: 'BSc Product Design',
        organisation: 'Northfield University',
        category: 'education',
        description: 'First-class honours.',
      },
    ];
    await act(async () =>
      root.render(<SkillChat skills={[]} asksAboutEntries />),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Tell me about your degree');
    expect(container.textContent).toContain(
      'BSc Product Design, Northfield University',
    );

    await act(async () => button('Type it').click());
    expect(
      container.querySelector('textarea')!.getAttribute('placeholder'),
    ).toContain('My final project');
  });

  it('finds thin projects on the CV, after the skills', async () => {
    cv = {
      profile: { currentRole: { value: null }, summary: { value: null } },
      extras: { skills: [] },
      experiences: [
        {
          category: 'employment',
          roleTitle: { value: 'Shop Assistant' },
          organisation: { value: 'Alder Books' },
          description: { value: 'Short.' },
        },
        {
          category: 'project',
          roleTitle: { value: 'Campus Map App' },
          organisation: { value: null },
          description: { value: '' },
        },
      ],
      // The full lines: the job has plenty, the project has none.
      details: {
        work: [['Ran the till.', 'Set up the window displays.']],
        education: [],
        projects: [{ description: [], technologies: [] }],
        skills: [],
        inferences: [],
      },
    };
    await act(async () =>
      root.render(<SkillChat skills={['CAD']} asksAboutEntries />),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('heard of CAD');

    await act(async () => button('Nope').click());
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(container.textContent).toContain('What did you do on it?');
    expect(container.textContent).toContain('Campus Map App');
    expect(container.textContent).not.toContain('Alder Books');
  });

  it('skips an entry for good, and leaves out ones already told about', async () => {
    places = [
      { title: 'Barista', organisation: 'Fernhill Café' },
      { title: 'Tutor', organisation: null },
      {
        title: 'Tutoring',
        organisation: null,
        category: 'other',
        description: 'At: Tutor\nI tutored GCSE maths.',
      },
    ];
    await act(async () =>
      root.render(<SkillChat skills={[]} asksAboutEntries />),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Barista, Fernhill Café');

    await act(async () => button('Skip this one').click());
    expect(answers()['entry:barista, fernhill café'].heard).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    await act(async () => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    // Tutor already has a story: nothing left to ask.
    expect(container.textContent).toBe('');
    expect(
      backend.mock.calls.some(
        ([input]) => input.action === 'experiences.create',
      ),
    ).toBe(false);
  });

  it('still names the entry she’s asking about when the topic moves on', async () => {
    places = [{ title: 'Barista', organisation: 'Fernhill Café' }];
    await act(async () =>
      root.render(<SkillChat topic="profile" skills={[]} asksAboutEntries />),
    );
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(container.textContent).toContain('Barista, Fernhill Café');

    // An application opens over Profile; it doesn't ask about entries.
    await act(async () =>
      root.render(<SkillChat topic="application:1" skills={[]} />),
    );
    expect(container.textContent).toContain('Barista, Fernhill Café');
    expect(container.textContent).not.toContain('entry:');
  });

  it('only asks about entries where it’s turned on', async () => {
    places = [{ title: 'Barista', organisation: 'Fernhill Café' }];
    await act(async () => root.render(<SkillChat skills={[]} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    await act(async () => {
      vi.advanceTimersByTime(EXIT_MS);
    });
    expect(container.textContent).toBe('');
  });

  it('asks which role a story happened in, and files it there', async () => {
    places = [{ title: 'Lead Product Designer', organisation: 'Dojo' }];
    await act(async () => root.render(<SkillChat skills={['CAD']} />));
    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    await act(async () => button('Yep').click());
    await act(async () => button('Could use it').click());
    await act(async () => button('Type it').click());
    const box = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )!.set!.call(box, 'Modelled a card reader stand');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button('Send').click());
    expect(container.textContent).toContain('where was this?');
    await act(async () => button('Lead Product Designer, Dojo').click());
    const story = backend.mock.calls.find(
      ([input]) => input.action === 'experiences.create',
    )![0].payload;
    expect(story.description).toBe(
      'At: Lead Product Designer, Dojo\nModelled a card reader stand',
    );
  });
});
