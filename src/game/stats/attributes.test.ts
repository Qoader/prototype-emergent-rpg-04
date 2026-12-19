import { describe, expect, it } from 'vitest';
import { ARCHETYPES, rollAttributes } from './attributes';

describe('attributes', () => {
  it('gives the player its archetype regardless of variation', () => {
    expect(rollAttributes('player', 'player', 7, true)).toEqual(ARCHETYPES.player);
  });
  it('returns archetypes unchanged when variation is off', () => {
    expect(rollAttributes('goblin', 'goblin-a-0', 7, false)).toEqual(ARCHETYPES.goblin);
  });
  it('varies NPCs by at most one point, reproducibly from seed and id', () => {
    const a = rollAttributes('adventurer', 'adventurer-x', 11, true);
    expect(rollAttributes('adventurer', 'adventurer-x', 11, true)).toEqual(a);
    for (const key of Object.keys(a) as (keyof typeof a)[])
      expect(Math.abs(a[key] - ARCHETYPES.adventurer[key])).toBeLessThanOrEqual(1);
    const ids = Array.from({ length: 20 }, (_, i) => rollAttributes('goblin', `g-${i}`, 3, true));
    expect(new Set(ids.map((value) => JSON.stringify(value))).size).toBeGreaterThan(1);
  });
});
