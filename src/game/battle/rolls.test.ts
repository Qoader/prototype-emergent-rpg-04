import { describe, expect, it } from 'vitest';
import { applyBattleCommand, createBattle } from './engine';
import { createCombatant } from './rules';
import { archetypeProfile } from '../stats/actorStats';
import type { BattleState } from './types';

const duel = (rng?: number, defenderAgility = 6, dodgeBonus = 0): BattleState => {
  const player = createCombatant('player', 'player', { col: 4, row: 4 });
  const goblin = createCombatant('g', 'goblin', { col: 5, row: 4 }, 'goblin', {
    ...archetypeProfile('goblin'),
    hp: 99,
    maxHp: 99,
    agility: defenderAgility,
    // Keep the player first in initiative whatever the defender's agility.
    wits: 10 - defenderAgility,
    dodgeBonus
  });
  return createBattle([player, goblin], undefined, rng);
};
const attack = (state: BattleState) => {
  const transition = applyBattleCommand(state, {
    kind: 'attack',
    actorId: 'player',
    targetId: 'g'
  });
  if ('error' in transition) throw new Error(transition.error);
  return transition;
};
const hits = (seed: number, swings: number, defenderAgility = 6, dodgeBonus = 0) => {
  let total = 0;
  for (let i = 0; i < swings; i++) {
    const result = attack(duel(seed + i * 7919, defenderAgility, dodgeBonus));
    if (result.events[0]!.kind === 'attack' && result.events[0].hit) total++;
  }
  return total;
};

describe('battle hit rolls', () => {
  it('always hits without a seeded stream', () => {
    const { events } = attack(duel());
    expect(events[0]).toMatchObject({ kind: 'attack', hit: true, damage: 4 });
  });
  it('rolls reproducibly from the battle state and advances it', () => {
    const first = attack(duel(1234));
    const second = attack(duel(1234));
    expect(first.events[0]).toEqual(second.events[0]);
    expect(first.state.rng).not.toBe(1234);
  });
  it('deals no damage on a miss but still spends the action point', () => {
    for (let seed = 0; seed < 200; seed++) {
      const { events, state } = attack(duel(seed));
      if (events[0]!.kind !== 'attack' || events[0].hit) continue;
      expect(events[0]).toMatchObject({ damage: 0, remainingHp: 99 });
      expect(state.combatants.player.ap).toBe(0);
      return;
    }
    throw new Error('no miss in 200 seeds');
  });
  it('lands roughly at the agility-based hit chance', () => {
    expect(hits(1, 400) / 400).toBeGreaterThan(0.68);
    expect(hits(1, 400) / 400).toBeLessThan(0.82);
    expect(hits(1, 400, 1)).toBeGreaterThan(hits(1, 400, 10));
  });
});

describe('skill bonuses in hit rolls', () => {
  it('lets the defender’s Evasion lower the hit chance', () => {
    // Agility alone gives 75%; a 0.25 dodge bonus drops it to the 50% floor.
    expect(hits(1, 400, 6, 0.25) / 400).toBeLessThan(0.58);
    expect(hits(1, 400, 6, 0.25)).toBeLessThan(hits(1, 400, 6));
  });
  it('lets the attacker’s Melee offset the defender’s Evasion', () => {
    const state = duel(1, 6, 0.1);
    state.combatants.player.hitBonus = 0.1;
    const evenly = attack(state).events[0];
    const unskilled = attack(duel(1, 6)).events[0];
    expect(evenly).toEqual(unskilled);
  });
});

describe('initiative', () => {
  it('orders initial combatants by agility plus wits, keeping ties in order', () => {
    const slow = createCombatant('player', 'player', { col: 2, row: 4 });
    const quick = createCombatant('g', 'goblin', { col: 6, row: 4 }, 'goblin', {
      ...archetypeProfile('goblin'),
      agility: 8
    });
    expect(createBattle([slow, quick]).turnOrder).toEqual(['g', 'player']);
    expect(createBattle([slow, quick]).activeId).toBe('g');
    const tied = createCombatant('g', 'goblin', { col: 6, row: 4 });
    expect(createBattle([slow, tied]).turnOrder).toEqual(['player', 'g']);
  });
});
