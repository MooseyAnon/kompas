// @vitest-environment jsdom
import { fakeLottie, lottiePlayers } from './fixtures/fake-lottie';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('lottie-web/build/player/lottie_light', () => fakeLottie());
import { Companion } from '../src/renderer/presentation/taste/companion/Companion';
import { HoodPicker } from '../src/renderer/presentation/taste/companion/HoodPicker';
import { SEGMENTS } from '../src/renderer/presentation/taste/companion/rig';
import type { HoodId } from '../src/renderer/presentation/taste/companion/hoods';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const IDLE_START = ['playSegments', SEGMENTS.idle, true];

function lastCall(player: (typeof lottiePlayers)[number]) {
  return player.calls[player.calls.length - 1];
}

function completeLoop(player: (typeof lottiePlayers)[number]) {
  const listener = player.calls.find(
    ([name, event]) => name === 'addEventListener' && event === 'complete',
  )?.[2] as () => void;
  act(() => listener());
}

beforeEach(() => {
  lottiePlayers.length = 0;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('Taste companion', () => {
  it('plays idle, and fidgets every fourth loop', async () => {
    await act(async () => root.render(<Companion hood="bunny" />));

    const [player] = lottiePlayers;
    expect(player.calls).toContainEqual(IDLE_START);

    for (let loop = 1; loop <= 3; loop += 1) {
      completeLoop(player);
      expect(lastCall(player)).toEqual(IDLE_START);
    }
    completeLoop(player);
    expect(lastCall(player)).toEqual(['playSegments', SEGMENTS.fidget, true]);
  });

  it('holds the first frame when still, without rebuilding', async () => {
    await act(async () => root.render(<Companion hood="tomato" />));
    await act(async () => root.render(<Companion hood="tomato" still />));

    expect(lottiePlayers).toHaveLength(1);
    expect(lastCall(lottiePlayers[0])).toEqual([
      'goToAndStop',
      SEGMENTS.idle[0],
      true,
    ]);
  });

  it('holds still when reduced motion is on', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce'),
    }));
    await act(async () => root.render(<Companion hood="tomato" />));

    expect(lottiePlayers[0].calls).not.toContainEqual(IDLE_START);
    expect(lastCall(lottiePlayers[0])).toEqual([
      'goToAndStop',
      SEGMENTS.idle[0],
      true,
    ]);
  });

  it('builds a new player for a new hood and drops the old one', async () => {
    await act(async () => root.render(<Companion hood="tomato" />));
    await act(async () => root.render(<Companion hood="squid" />));

    expect(lottiePlayers).toHaveLength(2);
    expect(lastCall(lottiePlayers[0])).toEqual(['destroy']);
    expect(JSON.stringify(lottiePlayers[1].data)).toContain('SQUID');
  });
});

describe('Taste hood picker', () => {
  it('slides to the next and previous hood, wrapping round', async () => {
    let picked: HoodId = 'tomato';
    const render = () =>
      root.render(
        <HoodPicker
          value={picked}
          onChange={(hood) => {
            picked = hood;
          }}
        />,
      );
    await act(async () => render());

    const arrow = (name: string) =>
      container.querySelector<HTMLButtonElement>(
        `button[aria-label="${name}"]`,
      )!;
    act(() => arrow('Try the alpaca hood').click());
    expect(picked).toBe('alpaca');

    await act(async () => render());
    act(() => arrow('Try the tomato hood').click());
    expect(picked).toBe('tomato');
  });
});
