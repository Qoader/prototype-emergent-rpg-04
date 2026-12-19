import { describe, expect, it } from 'vitest';
import { announceLevelUps, initialBattleNotice, reduceBattleNotice } from './notice';

describe('battle notice presentation reducer', () => {
  it('summarizes actions and ignores bare handoffs', () => {
    const initial = initialBattleNotice();
    const moved = reduceBattleNotice(initial, [
      {
        kind: 'move',
        actorId: 'player',
        from: { col: 2, row: 4 },
        to: { col: 3, row: 4 },
        cost: 1,
        path: [
          { col: 2, row: 4 },
          { col: 3, row: 4 }
        ]
      }
    ]);
    expect(moved.message).toContain('cost 1 MP');
    expect(reduceBattleNotice(moved, [{ kind: 'turn-start', actorId: 'goblin', turn: 1 }])).toBe(
      moved
    );
  });
  it('does not revise for empty animation/rejected batches', () => {
    const initial = initialBattleNotice();
    expect(reduceBattleNotice(initial, [])).toBe(initial);
  });
  it('announces faction-specific reinforcements and next-round eligibility', () => {
    expect(
      reduceBattleNotice(initialBattleNotice(), [
        {
          kind: 'combatant-joined',
          actorId: 'adventurer-town',
          position: { col: 0, row: 4 },
          eligibleFromRound: 2
        }
      ]).message
    ).toContain('acts next round');
  });
  it('reports hits with damage and misses without', () => {
    const attack = (hit: boolean) =>
      reduceBattleNotice(initialBattleNotice(), [
        {
          kind: 'attack',
          actorId: 'player',
          targetId: 'g',
          hit,
          damage: hit ? 4 : 0,
          remainingHp: 4
        }
      ]).message;
    expect(attack(true)).toBe('You attack the goblin for 4 damage.');
    expect(attack(false)).toBe('You attack the goblin and miss.');
  });
  it('appends the player’s skill level-ups', () => {
    const initial = initialBattleNotice();
    expect(announceLevelUps(initial, [])).toBe(initial);
    expect(
      announceLevelUps(initial, [
        { skill: 'melee', level: 2 },
        { skill: 'toughness', level: 1 }
      ])
    ).toEqual({
      message: 'Battle begins. Your turn. Melee rose to 2. Toughness rose to 1.',
      revision: 1,
      role: 'status'
    });
  });
});
