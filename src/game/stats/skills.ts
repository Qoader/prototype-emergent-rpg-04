import type { BattleCombatant, BattleEvent } from '../battle/types';

/**
 * Skills improve with practice. Every actor (player and NPCs) carries XP per
 * skill; levels follow from XP and add small bonuses on top of the values
 * derived from attributes. Level 0 changes nothing, so archetype numbers hold
 * until an actor has actually practised.
 */
export const SKILL_IDS = ['melee', 'evasion', 'toughness', 'searching'] as const;
export type SkillId = (typeof SKILL_IDS)[number];
export type SkillXp = Record<SkillId, number>;

export const SKILL_NAMES: Readonly<Record<SkillId, string>> = {
  melee: 'Melee',
  evasion: 'Evasion',
  toughness: 'Toughness',
  searching: 'Searching'
};

export const MAX_SKILL_LEVEL = 10;
/** Total XP needed to reach `level`: 20, 80, 180, … 2000 at the cap. */
export const xpForLevel = (level: number) => 20 * level * level;
export const levelFor = (xp: number) =>
  Math.min(MAX_SKILL_LEVEL, Math.floor(Math.sqrt(Math.max(0, xp) / 20)));

export const emptySkills = (): SkillXp => ({ melee: 0, evasion: 0, toughness: 0, searching: 0 });

/*
 * Bonuses per level. Melee damage and Toughness HP are tuned together: +1 ATK
 * per 3 Melee levels against +1 HP per Toughness level keeps the archetype
 * ratio of about 3 HP per point of attack, so two equally seasoned fighters
 * still need about as many hits to kill each other as two novices do.
 */
/** Added to the attacker's hit chance per Melee level (before the 50–95% clamp). */
export const MELEE_HIT_PER_LEVEL = 0.015;
export const MELEE_LEVELS_PER_ATTACK = 3;
/** Subtracted from an attacker's hit chance per defender Evasion level. */
export const EVASION_DODGE_PER_LEVEL = 0.015;
export const TOUGHNESS_HP_PER_LEVEL = 1;
/** Search time shrinks by this fraction per Searching level. */
export const SEARCH_TIME_PER_LEVEL = 0.03;
export const SEARCH_FIND_PER_LEVEL = 0.02;

export const meleeAttackBonus = (level: number) => Math.floor(level / MELEE_LEVELS_PER_ATTACK);
export const meleeHitBonus = (level: number) => level * MELEE_HIT_PER_LEVEL;
export const evasionDodgeBonus = (level: number) => level * EVASION_DODGE_PER_LEVEL;
export const toughnessHpBonus = (level: number) => level * TOUGHNESS_HP_PER_LEVEL;
export const searchTimeFactor = (level: number) => 1 - level * SEARCH_TIME_PER_LEVEL;
export const searchFindBonus = (level: number) => level * SEARCH_FIND_PER_LEVEL;

/** XP awards. Harder practice is worth more; trivial repetition is worth nothing. */
export const PRACTICE_XP = {
  meleeHit: 3,
  meleeMiss: 1,
  /** Extra Melee XP per point the target's agility exceeds the attacker's. */
  meleePerAgilityGap: 1,
  dodge: 2,
  struck: 1,
  /** Toughness XP per point of damage taken. */
  toughnessPerDamage: 1,
  /** Searching a tile for the first time. */
  searchFound: 4,
  searchEmpty: 1
} as const;

export type Practice = { actorId: string; skill: SkillId; xp: number };

/**
 * Practice earned from one battle transition's events. Read the combatants
 * from the state the events came from: an attack's target is still listed
 * there even when it died or fled.
 */
export function battlePractice(
  events: readonly BattleEvent[],
  combatants: Readonly<Record<string, Pick<BattleCombatant, 'agility'>>>
): Practice[] {
  const practice: Practice[] = [];
  for (const event of events) {
    if (event.kind !== 'attack') continue;
    const attacker = combatants[event.actorId];
    const target = combatants[event.targetId];
    const gap = attacker && target ? Math.max(0, target.agility - attacker.agility) : 0;
    const melee = event.hit ? PRACTICE_XP.meleeHit : PRACTICE_XP.meleeMiss;
    practice.push({
      actorId: event.actorId,
      skill: 'melee',
      xp: melee + gap * PRACTICE_XP.meleePerAgilityGap
    });
    practice.push({
      actorId: event.targetId,
      skill: 'evasion',
      xp: event.hit ? PRACTICE_XP.struck : PRACTICE_XP.dodge
    });
    if (event.hit && event.damage > 0)
      practice.push({
        actorId: event.targetId,
        skill: 'toughness',
        xp: event.damage * PRACTICE_XP.toughnessPerDamage
      });
  }
  return practice;
}

/** Searching XP for a finished search; nothing for a tile searched before. */
export const searchPractice = (firstTime: boolean, foundAny: boolean) =>
  !firstTime ? 0 : foundAny ? PRACTICE_XP.searchFound : PRACTICE_XP.searchEmpty;
