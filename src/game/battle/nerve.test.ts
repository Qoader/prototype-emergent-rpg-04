import { describe, expect, it } from 'vitest';
import { applyBattleCommand, createBattle, NERVE_LOSS } from './engine';
import { chooseGoblinCommand } from './ai';
import { createCombatant } from './rules';
import { canFlee } from './legality';
import { archetypeProfile } from '../stats/actorStats';
import type { BattleState } from './types';

/** Player at (4,4) beside goblin g at (5,4); a second goblin h waits at (8,8). */
const battle = (): BattleState =>
  createBattle([
    createCombatant('player', 'player', { col: 4, row: 4 }),
    createCombatant('g', 'goblin', { col: 5, row: 4 }, 'goblin', {
      ...archetypeProfile('goblin'),
      maxHp: 20,
      hp: 20
    }),
    createCombatant('h', 'goblin', { col: 8, row: 8 })
  ]);
const apply = (state: BattleState, command: Parameters<typeof applyBattleCommand>[1]) => {
  const result = applyBattleCommand(state, command);
  if ('error' in result) throw new Error(result.error);
  return result;
};

describe('battle nerve', () => {
  it('drops when hit, and again the first time the combatant is badly hurt', () => {
    const state = battle();
    const start = state.combatants.g!.nerve;
    let next = apply(state, { kind: 'attack', actorId: 'player', targetId: 'g' }).state;
    expect(next.combatants.g!.nerve).toBe(start - NERVE_LOSS.hit);
    next.combatants.g!.hp = 7;
    next.activeId = 'player';
    next.phase = 'acting';
    next.combatants.player.ap = 1;
    next = apply(next, { kind: 'attack', actorId: 'player', targetId: 'g' }).state;
    expect(next.combatants.g!.hp).toBe(3);
    expect(next.combatants.g!.nerve).toBe(
      Math.max(0, start - 2 * NERVE_LOSS.hit - NERVE_LOSS.badlyHurt)
    );
  });
  it('shakes every ally when one falls', () => {
    const state = battle();
    state.combatants.g!.hp = 4;
    const before = state.combatants.h!.nerve;
    const next = apply(state, { kind: 'attack', actorId: 'player', targetId: 'g' }).state;
    expect(next.combatants.h!.nerve).toBe(Math.max(0, before - NERVE_LOSS.allyFell));
  });
});

describe('fleeing', () => {
  it('is only legal from an edge cell on one’s own turn', () => {
    const state = battle();
    expect(canFlee(state, 'player')).toBe(false);
    state.combatants.player.position = { col: 0, row: 4 };
    expect(canFlee(state, 'player')).toBe(true);
    expect(canFlee(state, 'h')).toBe(false);
  });
  it('removes the combatant from the fight and ends its turn', () => {
    const state = battle();
    state.combatants.player.position = { col: 0, row: 4 };
    const { state: next, events } = apply(state, { kind: 'flee', actorId: 'player' });
    expect(next.combatants.player.fled).toBe(true);
    expect(events.map((event) => event.kind)).toContain('fled');
    // With no ally left in the fight, the player's side has lost the field.
    expect(next.outcome).toBe('defeat');
  });
  it('wins the battle for the other side once every foe has fled', () => {
    let state = battle();
    delete state.combatants.h;
    state.turnOrder = ['player', 'g'];
    state = apply(state, { kind: 'end-turn', actorId: 'player' }).state;
    state.combatants.g!.position = { col: 9, row: 4 };
    const result = apply(state, { kind: 'flee', actorId: 'g' });
    expect(result.state.outcome).toBe('victory');
  });
  it('makes a broken AI combatant retreat to the edge, then flee', () => {
    let state = apply(battle(), { kind: 'end-turn', actorId: 'player' }).state;
    expect(state.activeId).toBe('g');
    state.combatants.g!.nerve = 0;
    const kinds: string[] = [];
    for (let turn = 0; turn < 4 && !state.combatants.g!.fled; turn++) {
      state.activeId = 'g';
      state.phase = 'acting';
      state.combatants.g!.mp = 3;
      const command = chooseGoblinCommand(state);
      kinds.push(command.kind);
      state = apply(state, command).state;
    }
    // Four tiles from the nearest edge with 3 MP: one move, a step, then flee.
    expect(kinds).toEqual(['move', 'move', 'flee']);
    expect(state.combatants.g!.fled).toBe(true);
  });
  it('frees the cell and the target once a combatant has fled', () => {
    const state = battle();
    state.combatants.g!.fled = true;
    const move = apply(state, { kind: 'move', actorId: 'player', destination: { col: 5, row: 4 } });
    expect(move.state.combatants.player.position).toEqual({ col: 5, row: 4 });
  });
});
