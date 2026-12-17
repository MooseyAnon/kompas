import { describe, expect, it } from 'vitest';
import {
  HOODS,
  isHood,
} from '../src/renderer/presentation/taste/companion/hoods';
import { companionAnimation } from '../src/renderer/presentation/taste/companion/rig';

type Rig = {
  assets: { id: string; p: string }[];
  layers: { ind: number; refId?: string; parent?: number; nm: string }[];
};

describe('Taste companion rig', () => {
  it('puts each hood on the head socket, above the face and below the neck', () => {
    for (const hood of HOODS) {
      const rig = companionAnimation(hood.id) as Rig;
      const order = rig.layers.map((layer) => layer.ind);
      const headpiece = rig.layers.find((layer) => layer.ind === 20)!;

      expect(headpiece.refId).toBe('hood');
      expect(headpiece.parent).toBe(2);
      expect(order.indexOf(20)).toBe(order.indexOf(6) + 1);
      expect(order.indexOf(20)).toBeLessThan(order.indexOf(15));
      expect(rig.assets.map((asset) => asset.id)).toEqual(['body', 'hood']);
      expect(rig.assets.every((asset) => asset.p.length > 0)).toBe(true);
    }
  });

  it('builds a fresh copy each time, leaving the shared rig alone', () => {
    const a = companionAnimation('tomato') as Rig;
    const b = companionAnimation('bunny') as Rig;

    expect(a.layers.filter((layer) => layer.ind === 20)).toHaveLength(1);
    expect(b.layers.filter((layer) => layer.ind === 20)).toHaveLength(1);
    expect(a.layers.find((l) => l.ind === 20)!.nm).toContain('TOMATO');
    expect(b.layers.find((l) => l.ind === 20)!.nm).toContain('BUNNY');
    expect(isHood('kopi')).toBe(false);
  });
});
