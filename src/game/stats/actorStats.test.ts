import { describe, expect, it } from 'vitest';
import { archetypeProfile, createActorStatsService } from './actorStats';
import { PLAYER_BATTLE_STATS, GOBLIN_BATTLE_STATS } from '../battle/rules';

describe('actor stats service', () => {
  it('keeps the archetype battle constants', () => {
    expect(PLAYER_BATTLE_STATS).toEqual({ attack: 4, maxHp: 12, maxAp: 1, maxMp: 3 });
    expect(GOBLIN_BATTLE_STATS).toEqual({ attack: 3, maxHp: 8, maxAp: 1, maxMp: 3 });
  });
  it('builds combat profiles from the record and falls back to archetypes', () => {
    const stats = createActorStatsService({ seed: 1, variation: false });
    stats.register('adventurer-a', 'adventurer');
    expect(stats.combatProfile('adventurer-a', 'adventurer')).toMatchObject({
      attack: 4,
      maxHp: 14,
      hp: 14
    });
    expect(stats.combatProfile('unknown', 'goblin')).toEqual(archetypeProfile('goblin'));
  });
  it('carries battle damage back into the world and heals to max', () => {
    const stats = createActorStatsService({ seed: 1 });
    stats.register('player', 'player');
    stats.applyBattleResult({ id: 'player', hp: 3, stamina: 12 });
    expect(stats.combatProfile('player', 'player').hp).toBe(3);
    expect(stats.isWounded('player')).toBe(true);
    expect(stats.heal('player', 20)).toBe(9);
    stats.applyBattleResult({ id: 'player', hp: 2, stamina: 0 });
    stats.restoreFull('player');
    expect(stats.vitals('player')).toMatchObject({ hp: 12, stamina: 20, satiety: 100 });
  });
  it('ignores a fallen combatant, which leaves the world instead', () => {
    const stats = createActorStatsService({ seed: 1 });
    stats.register('player', 'player');
    stats.applyBattleResult({ id: 'player', hp: 0, stamina: 0 });
    expect(stats.vitals('player')?.hp).toBe(12);
  });
  it('eats a carried ration when hungry and weakens when starving', () => {
    let rations = 1;
    const stats = createActorStatsService({
      seed: 1,
      consumeRation: () => (rations > 0 ? (rations--, true) : false)
    });
    stats.register('player', 'player');
    stats.tick(15 * 61, () => 'walking');
    expect(rations).toBe(0);
    expect(stats.vitals('player')!.satiety).toBeGreaterThan(80);
    stats.tick(15 * 100, () => 'walking');
    expect(stats.snapshot('player')!.starving).toBe(true);
    expect(stats.combatProfile('player', 'player').attack).toBe(4);
    expect(stats.snapshot('player')!.derived.attack).toBe(4);
  });
  it('leaves frozen actors unchanged', () => {
    const stats = createActorStatsService({ seed: 1 });
    stats.register('player', 'player');
    stats.tick(600, () => undefined);
    expect(stats.vitals('player')!.satiety).toBe(100);
  });
  it('derives load, speed and fatigue from the inventory', () => {
    const stats = createActorStatsService({
      seed: 1,
      load: () => ({ weightGrams: 26000, capacityGrams: 30000 })
    });
    stats.register('player', 'player');
    expect(stats.snapshot('player')!.load.tier).toBe('heavy');
    expect(stats.combatProfile('player', 'player').maxMp).toBe(1);
    expect(stats.speedFactor('player')).toBeCloseTo(0.6);
  });
  it('turns practice into skill levels and their bonuses', () => {
    const stats = createActorStatsService({ seed: 1, variation: false });
    stats.register('player', 'player');
    expect(stats.practice('player', 'melee', 19)).toBeUndefined();
    expect(stats.practice('player', 'melee', 161)).toEqual({
      actorId: 'player',
      skill: 'melee',
      level: 3
    });
    expect(stats.combatProfile('player', 'player')).toMatchObject({
      attack: 5,
      hitBonus: 0.045,
      dodgeBonus: 0
    });
    stats.practice('player', 'toughness', 80);
    expect(stats.snapshot('player')!.derived.maxHp).toBe(14);
    // A bigger maximum leaves current HP alone; resting fills the rest.
    expect(stats.vitals('player')!.hp).toBe(12);
    expect(stats.heal('player', 5)).toBe(2);
    stats.practice('player', 'searching', 2000);
    expect(stats.searchSeconds('player')).toBeCloseTo(3.5);
    expect(stats.findChance('player')).toBeCloseTo(0.95);
    expect(stats.snapshot('player')!.skills).toMatchObject({
      melee: { level: 3, xp: 180, nextLevelXp: 320 },
      searching: { level: 10, nextLevelXp: null },
      evasion: { level: 0, xp: 0, nextLevelXp: 20 }
    });
  });
  it('gains nothing with skill progression off', () => {
    const stats = createActorStatsService({ seed: 1, skillProgression: false });
    stats.register('player', 'player');
    expect(stats.practice('player', 'toughness', 500)).toBeUndefined();
    expect(stats.skillLevel('player', 'toughness')).toBe(0);
    expect(stats.snapshot('player')!.derived.maxHp).toBe(12);
  });
});
