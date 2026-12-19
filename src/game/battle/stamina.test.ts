import { describe, expect, it } from 'vitest';
import { applyBattleCommand, createBattle } from './engine';
import { ATTACK_STAMINA, createCombatant } from './rules';
import { archetypeProfile } from '../stats/actorStats';

const adjacent = (playerStamina: number) =>
  createBattle([
    createCombatant('player', 'player', { col: 4, row: 4 }, 'player', {
      ...archetypeProfile('player'),
      stamina: playerStamina
    }),
    createCombatant('g', 'goblin', { col: 5, row: 4 }, 'goblin', {
      ...archetypeProfile('goblin'),
      hp: 50,
      maxHp: 50
    })
  ]);

describe('battle stamina', () => {
  it('spends stamina on each attack', () => {
    const result = applyBattleCommand(adjacent(10), {
      kind: 'attack',
      actorId: 'player',
      targetId: 'g'
    });
    expect('error' in result).toBe(false);
    expect(result.state.combatants.player.stamina).toBe(10 - ATTACK_STAMINA);
  });
  it('makes an exhausted combatant catch its breath before it can attack again', () => {
    const exhausted = adjacent(0);
    expect(exhausted.combatants.player.ap).toBe(0);
    let state = applyBattleCommand(exhausted, { kind: 'end-turn', actorId: 'player' }).state;
    state = applyBattleCommand(state, { kind: 'end-turn', actorId: 'g' }).state;
    // Winded: the turn starts without AP while the breath recovers.
    expect(state.activeId).toBe('player');
    expect(state.combatants.player).toMatchObject({ ap: 0, stamina: ATTACK_STAMINA });
    state = applyBattleCommand(state, { kind: 'end-turn', actorId: 'player' }).state;
    state = applyBattleCommand(state, { kind: 'end-turn', actorId: 'g' }).state;
    expect(state.combatants.player.ap).toBe(1);
  });
});
