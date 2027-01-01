/**
 * A stand-in for lottie-web in component tests. Not a test itself: jsdom
 * can't run the real player, so this records what our components ask each
 * player to do, for the tests to check.
 *
 * Use it with `vi.mock('lottie-web/build/player/lottie_light', () =>
 * fakeLottie())`.
 */

/** Every Lottie player made in a test, with the calls it received. */
export const lottiePlayers: { data: unknown; calls: unknown[][] }[] = [];

/** A stand-in for lottie-web: records what each player is asked to do. */
export function fakeLottie() {
  return {
    default: {
      loadAnimation: (options: { animationData: unknown }) => {
        const player = {
          data: options.animationData,
          calls: [] as unknown[][],
        };
        lottiePlayers.push(player);
        const record =
          (name: string) =>
          (...args: unknown[]) =>
            player.calls.push([name, ...args]);
        return {
          playSegments: record('playSegments'),
          goToAndStop: record('goToAndStop'),
          addEventListener: record('addEventListener'),
          destroy: record('destroy'),
        };
      },
    },
  };
}

// jsdom has no canvas; lottie-web probes one when its module loads.
if (typeof HTMLCanvasElement !== 'undefined')
  HTMLCanvasElement.prototype.getContext = () => null;
