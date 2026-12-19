import { describe, expect, it } from 'vitest';
import { ARCHETYPES } from './attributes';
import {
  attackFor,
  capacityGramsFor,
  findChanceFor,
  hitChance,
  initiativeFor,
  loadTier,
  maxHpFor,
  maxMpFor,
  noticeRadiusFor,
  searchSecondsFor,
  speedFactorFor
} from './derived';

describe('derived stats', () => {
  it('reproduce the original battle constants at archetype values', () => {
    expect([attackFor(ARCHETYPES.player), maxHpFor(ARCHETYPES.player)]).toEqual([4, 12]);
    expect([attackFor(ARCHETYPES.goblin), maxHpFor(ARCHETYPES.goblin)]).toEqual([3, 8]);
    for (const kind of ['player', 'adventurer', 'goblin'] as const)
      expect(maxMpFor(ARCHETYPES[kind])).toBe(3);
  });
  it('reproduce the original perception and search values', () => {
    expect(noticeRadiusFor(ARCHETYPES.adventurer)).toBe(8);
    expect(noticeRadiusFor(ARCHETYPES.goblin)).toBe(8);
    expect(searchSecondsFor(ARCHETYPES.player)).toBe(5);
    expect(findChanceFor(ARCHETYPES.player)).toBeCloseTo(0.75);
    expect(capacityGramsFor(ARCHETYPES.player)).toBe(30000);
  });
  it('keeps the player first against archetype goblins on initiative ties', () => {
    expect(initiativeFor(ARCHETYPES.player)).toBe(initiativeFor(ARCHETYPES.goblin));
  });
  it('clamps hit chance between 50% and 95%', () => {
    expect(hitChance(5, 5)).toBeCloseTo(0.8);
    expect(hitChance(5, 6)).toBeCloseTo(0.75);
    expect(hitChance(1, 10)).toBe(0.5);
    expect(hitChance(10, 1)).toBe(0.95);
  });
  it('classifies load and applies its penalties', () => {
    expect(loadTier(14999, 30000)).toBe('light');
    expect(loadTier(15000, 30000)).toBe('burdened');
    expect(loadTier(25500, 30000)).toBe('heavy');
    expect(maxMpFor(ARCHETYPES.player, 'burdened')).toBe(2);
    expect(maxMpFor(ARCHETYPES.player, 'heavy')).toBe(1);
    expect(speedFactorFor(ARCHETYPES.player)).toBe(1);
    expect(speedFactorFor(ARCHETYPES.player, 'heavy', true)).toBeCloseTo(0.45);
  });
  it('adds the skill bonus to the hit chance inside the clamp', () => {
    expect(hitChance(5, 5, 0.1)).toBeCloseTo(0.9);
    expect(hitChance(5, 5, -0.1)).toBeCloseTo(0.7);
    expect(hitChance(6, 5, 0.15)).toBe(0.95);
    expect(hitChance(5, 6, -0.5)).toBe(0.5);
  });
});
