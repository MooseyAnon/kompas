import bodyArt from './art/body.png';
import alpacaArt from './art/hood-alpaca.png';
import bunnyArt from './art/hood-bunny.png';
import octopusArt from './art/hood-octopus.png';
import squidArt from './art/hood-squid.png';
import tangerineArt from './art/hood-tangerine.png';
import tomatoArt from './art/hood-tomato.png';
import hoods from './hoods.json';
import rig from './rig.json';
import type { HoodId } from './hoods';

const HOOD_ART: Record<HoodId, string> = {
  tomato: tomatoArt,
  tangerine: tangerineArt,
  squid: squidArt,
  octopus: octopusArt,
  bunny: bunnyArt,
  alpaca: alpacaArt,
};

/** Frames in the rig, 30 per second. */
export const SEGMENTS = {
  idle: [0, 60],
  walk: [60, 120],
  fidget: [120, 180],
} as const;
export type Segment = keyof typeof SEGMENTS;

/** The hood sits above the face and below the neck in the layer stack. */
const HOOD_AFTER_LAYER = 6;

type RigLayer = { ind: number } & Record<string, unknown>;
type HoodEntry = { layer: RigLayer; w: number; h: number };

/**
 * The companion's Lottie: one shared rig (face, blinking eyes, body, boots)
 * with the chosen headpiece layered on the head socket.
 */
export function companionAnimation(hood: HoodId): object {
  const data = JSON.parse(JSON.stringify(rig)) as {
    assets: Record<string, unknown>[];
    layers: RigLayer[];
  };
  data.assets[0] = { ...data.assets[0], u: '', p: bodyArt, e: 0 };

  const entry = (hoods as Record<string, HoodEntry>)[hood];
  data.assets.push({
    id: 'hood',
    w: entry.w,
    h: entry.h,
    u: '',
    p: HOOD_ART[hood],
    e: 0,
  });
  const at =
    data.layers.findIndex((layer) => layer.ind === HOOD_AFTER_LAYER) + 1;
  data.layers.splice(at, 0, JSON.parse(JSON.stringify(entry.layer)));

  return data;
}
