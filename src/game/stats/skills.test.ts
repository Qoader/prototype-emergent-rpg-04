import { describe, expect, it } from 'vitest';
import { ARCHETYPES } from './attributes';
import { attackFor, maxHpFor } from './derived';
import {
  battlePractice,
  levelFor,
  MAX_SKILL_LEVEL,
  meleeAttackBonus,
  searchPractice,
  toughnessHpBonus,
  xpForLevel
} from './skills';

describe('skill levels', () => {
  it('follow a quadratic XP curve up to the cap', () => {
    expect([0, 19, 20, 79, 80, 180].map(levelFor)).toEqual([0, 0, 1, 1, 2, 3]);
    expect(levelFor(xpForLevel(MAX_SKILL_LEVEL))).toBe(MAX_SKILL_LEVEL);
    expect(levelFor(1_000_000)).toBe(MAX_SKILL_LEVEL);
  });
  it('keep hits-to-kill steady when Melee and Toughness grow together', () => {
    const hitsToKill = (attacker: number, defender: number, level: number) =>
      Math.ceil(
        (maxHpFor({ grit: defender }) + toughnessHpBonus(level)) /
          (attackFor({ might: attacker }) + meleeAttackBonus(level))
      );
    const goblin = ARCHETYPES.goblin.might;
    const player = ARCHETYPES.player.grit;
    const novice = hitsToKill(goblin, player, 0);
    for (const level of [3, 6, 9]) expect(hitsToKill(goblin, player, level)).toBe(novice);
  });
});

describe('practice', () => {
  const combatants = { a: { agility: 5 }, b: { agility: 7 } };
  it('teaches the attacker Melee and the target Evasion and Toughness', () => {
    expect(
      battlePractice(
        [{ kind: 'attack', actorId: 'a', targetId: 'b', hit: true, damage: 4, remainingHp: 4 }],
        combatants
      )
    ).toEqual([
      // A more agile target is worth more practice.
      { actorId: 'a', skill: 'melee', xp: 5 },
      { actorId: 'b', skill: 'evasion', xp: 1 },
      { actorId: 'b', skill: 'toughness', xp: 4 }
    ]);
  });
  it('rewards a dodge with Evasion and no Toughness', () => {
    expect(
      battlePractice(
        [{ kind: 'attack', actorId: 'b', targetId: 'a', hit: false, damage: 0, remainingHp: 8 }],
        combatants
      )
    ).toEqual([
      { actorId: 'b', skill: 'melee', xp: 1 },
      { actorId: 'a', skill: 'evasion', xp: 2 }
    ]);
  });
  it('ignores events other than attacks', () => {
    expect(battlePractice([{ kind: 'fled', actorId: 'a' }], combatants)).toEqual([]);
  });
  it('gives Searching XP only for a tile searched for the first time', () => {
    expect([searchPractice(true, true), searchPractice(true, false)]).toEqual([4, 1]);
    expect(searchPractice(false, true)).toBe(0);
  });
});
