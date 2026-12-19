import type { BattleCombatant } from '../battle/types';
import { ARCHETYPES, rollAttributes, type ActorKind, type Attributes } from './attributes';
import {
  attackFor,
  capacityGramsFor,
  FATIGUE_THRESHOLD,
  findChanceFor,
  initiativeFor,
  loadEffects,
  loadTier,
  maxApFor,
  maxHpFor,
  maxMpFor,
  maxNerveFor,
  maxStaminaFor,
  noticeRadiusFor,
  searchSecondsFor,
  speedFactorFor,
  type LoadTier
} from './derived';
import {
  emptySkills,
  evasionDodgeBonus,
  levelFor,
  meleeAttackBonus,
  meleeHitBonus,
  searchFindBonus,
  searchTimeFactor,
  SKILL_IDS,
  toughnessHpBonus,
  xpForLevel,
  MAX_SKILL_LEVEL,
  type SkillId,
  type SkillXp
} from './skills';
import {
  BANDAGE_HEAL,
  fullVitals,
  HUNGRY_SATIETY,
  isStarving,
  RATION_SATIETY,
  SATIETY_MAX,
  tickVitals,
  type Activity,
  type Vitals
} from './vitals';

/** What a battle needs to build one combatant. */
export type CombatProfile = Pick<
  BattleCombatant,
  | 'attack'
  | 'maxHp'
  | 'hp'
  | 'maxAp'
  | 'maxMp'
  | 'agility'
  | 'wits'
  | 'maxNerve'
  | 'stamina'
  | 'hitBonus'
  | 'dodgeBonus'
>;
export type SkillProgress = {
  level: number;
  xp: number;
  /** Total XP at which the next level starts; null at the level cap. */
  nextLevelXp: number | null;
};
/** A skill that rose a level through practice. */
export type LevelUp = { actorId: string; skill: SkillId; level: number };
export type LoadSnapshot = { weightGrams: number; capacityGrams: number; tier: LoadTier };
export type ActorStatsSnapshot = {
  kind: ActorKind;
  attributes: Attributes;
  derived: {
    attack: number;
    maxHp: number;
    maxAp: number;
    maxMp: number;
    maxStamina: number;
    initiative: number;
    noticeRadius: number;
    searchSeconds: number;
    capacityGrams: number;
  };
  vitals: { hp: number; stamina: number; satiety: number; satietyMax: number };
  load: LoadSnapshot;
  skills: Record<SkillId, SkillProgress>;
  starving: boolean;
  fatigued: boolean;
};
type ActorRecord = {
  id: string;
  kind: ActorKind;
  attributes: Attributes;
  vitals: Vitals;
  skills: SkillXp;
};
type StatsOptions = {
  seed: number;
  /** Seeded per-NPC attribute variation; off for deterministic fixtures. */
  variation?: boolean;
  /** Skills gain XP through practice; off for fixtures that assert exact numbers. */
  skillProgression?: boolean;
  /** Current carried weight and capacity, when the actor has an inventory. */
  load?: (id: string) => { weightGrams: number; capacityGrams: number } | undefined;
  /** Removes one ration from the actor's inventory; true when one was eaten. */
  consumeRation?: (id: string) => boolean;
  /** Removes one bandage from an NPC's inventory; true when one was used. */
  consumeBandage?: (id: string) => boolean;
};

/** Combat profile of an actor that has no stats record (tests, scripted duels). */
export function archetypeProfile(kind: ActorKind): CombatProfile {
  const a = rollAttributes(kind, kind, 0, false);
  return {
    attack: attackFor(a),
    maxHp: maxHpFor(a),
    hp: maxHpFor(a),
    maxAp: maxApFor(),
    maxMp: maxMpFor(a),
    agility: a.agility,
    wits: a.wits,
    maxNerve: maxNerveFor(a),
    stamina: maxStaminaFor(a)
  };
}

/** Owns every world actor's attributes and persistent vitals. */
export function createActorStatsService(options: StatsOptions) {
  const records = new Map<string, ActorRecord>();
  /** Attributes after conditions: starvation weakens. */
  const effective = (record: ActorRecord): Attributes =>
    isStarving(record.vitals)
      ? { ...record.attributes, might: Math.max(1, record.attributes.might - 1) }
      : record.attributes;
  const level = (record: ActorRecord, skill: SkillId) => levelFor(record.skills[skill]);
  /** Max HP: grit plus Toughness. */
  const maxHpOf = (record: ActorRecord) =>
    maxHpFor(record.attributes) + toughnessHpBonus(level(record, 'toughness'));
  const loadOf = (record: ActorRecord): LoadSnapshot => {
    const load = options.load?.(record.id);
    const capacityGrams = load?.capacityGrams ?? capacityGramsFor(record.attributes);
    const weightGrams = load?.weightGrams ?? 0;
    return { weightGrams, capacityGrams, tier: loadTier(weightGrams, capacityGrams) };
  };
  const limitsOf = (record: ActorRecord) => ({
    maxHp: maxHpOf(record),
    maxStamina: maxStaminaFor(record.attributes),
    staminaDrain: loadEffects(loadOf(record).tier).staminaDrain
  });
  const fatigued = (record: ActorRecord) =>
    record.vitals.stamina < maxStaminaFor(record.attributes) * FATIGUE_THRESHOLD;

  const ratio = (record: ActorRecord) => record.vitals.hp / maxHpOf(record);

  const register = (id: string, kind: ActorKind) => {
    const attributes = rollAttributes(kind, id, options.seed, options.variation ?? true);
    const record: ActorRecord = {
      id,
      kind,
      attributes,
      vitals: fullVitals({ maxHp: maxHpFor(attributes), maxStamina: maxStaminaFor(attributes) }),
      skills: emptySkills()
    };
    records.set(id, record);
    return record;
  };
  /** Attack after conditions and Melee. */
  const attackOf = (record: ActorRecord) =>
    attackFor(effective(record)) + meleeAttackBonus(level(record, 'melee'));
  const combatProfile = (id: string, kind: ActorKind): CombatProfile => {
    const record = records.get(id);
    if (!record) return archetypeProfile(kind);
    const a = effective(record);
    const maxHp = maxHpOf(record);
    return {
      attack: attackOf(record),
      maxHp,
      hp: Math.max(1, Math.min(maxHp, record.vitals.hp)),
      maxAp: maxApFor(),
      maxMp: maxMpFor(a, loadOf(record).tier),
      agility: a.agility,
      wits: a.wits,
      maxNerve: maxNerveFor(a),
      stamina: record.vitals.stamina,
      hitBonus: meleeHitBonus(level(record, 'melee')),
      dodgeBonus: evasionDodgeBonus(level(record, 'evasion'))
    };
  };
  /** Writes a surviving combatant's condition back to the world. */
  const applyBattleResult = (combatant: Pick<BattleCombatant, 'id' | 'hp' | 'stamina'>) => {
    const record = records.get(combatant.id);
    if (!record || combatant.hp <= 0) return;
    record.vitals.hp = Math.min(maxHpOf(record), combatant.hp);
    record.vitals.stamina = Math.max(0, combatant.stamina);
  };
  /** Heals up to max; returns the hit points actually restored. */
  const heal = (id: string, amount: number) => {
    const record = records.get(id);
    if (!record) return 0;
    const before = record.vitals.hp;
    record.vitals.hp = Math.min(maxHpOf(record), before + amount);
    return record.vitals.hp - before;
  };
  const eat = (id: string, amount = RATION_SATIETY) => {
    const record = records.get(id);
    if (!record) return 0;
    const before = record.vitals.satiety;
    record.vitals.satiety = Math.min(SATIETY_MAX, before + amount);
    return record.vitals.satiety - before;
  };
  const restoreFull = (id: string) => {
    const record = records.get(id);
    if (record) record.vitals = fullVitals(limitsOf(record));
  };
  /**
   * Advances every actor's vitals. `activityFor` returns undefined for actors
   * that are frozen (committed to a battle), which then do not change.
   */
  const tick = (seconds: number, activityFor: (id: string) => Activity | undefined) => {
    for (const record of records.values()) {
      const activity = activityFor(record.id);
      if (!activity) continue;
      tickVitals(record.vitals, limitsOf(record), seconds, activity);
      if (record.vitals.satiety < HUNGRY_SATIETY && options.consumeRation?.(record.id))
        record.vitals.satiety = Math.min(SATIETY_MAX, record.vitals.satiety + RATION_SATIETY);
      // NPCs tend their own wounds; the player chooses when to use a bandage.
      if (record.kind !== 'player' && ratio(record) < 0.5 && options.consumeBandage?.(record.id))
        record.vitals.hp = Math.min(maxHpOf(record), record.vitals.hp + BANDAGE_HEAL);
    }
  };
  const searchSecondsOf = (record: ActorRecord) =>
    searchSecondsFor(record.attributes) * searchTimeFactor(level(record, 'searching'));
  const findChanceOf = (record: ActorRecord) =>
    Math.min(0.95, findChanceFor(record.attributes) + searchFindBonus(level(record, 'searching')));
  const skillsOf = (record: ActorRecord) => {
    const skills = {} as Record<SkillId, SkillProgress>;
    for (const skill of SKILL_IDS) {
      const current = level(record, skill);
      skills[skill] = {
        level: current,
        xp: record.skills[skill],
        nextLevelXp: current < MAX_SKILL_LEVEL ? xpForLevel(current + 1) : null
      };
    }
    return skills;
  };
  /**
   * Adds practice XP. Returns the new level when the skill rose, otherwise
   * undefined. A bigger maximum (Toughness) leaves current HP where it is.
   */
  const practice = (id: string, skill: SkillId, xp: number): LevelUp | undefined => {
    const record = records.get(id);
    if (!record || xp <= 0 || options.skillProgression === false) return undefined;
    const before = level(record, skill);
    record.skills[skill] += xp;
    const after = level(record, skill);
    return after > before ? { actorId: id, skill, level: after } : undefined;
  };
  const snapshot = (id: string): ActorStatsSnapshot | undefined => {
    const record = records.get(id);
    if (!record) return undefined;
    const a = effective(record);
    const load = loadOf(record);
    return {
      kind: record.kind,
      attributes: { ...record.attributes },
      derived: {
        attack: attackOf(record),
        maxHp: maxHpOf(record),
        maxAp: maxApFor(),
        maxMp: maxMpFor(a, load.tier),
        maxStamina: maxStaminaFor(a),
        initiative: initiativeFor(a),
        noticeRadius: noticeRadiusFor(a),
        searchSeconds: searchSecondsOf(record),
        capacityGrams: capacityGramsFor(record.attributes)
      },
      vitals: {
        hp: record.vitals.hp,
        stamina: Math.round(record.vitals.stamina * 10) / 10,
        satiety: Math.round(record.vitals.satiety),
        satietyMax: SATIETY_MAX
      },
      load,
      skills: skillsOf(record),
      starving: isStarving(record.vitals),
      fatigued: fatigued(record)
    };
  };
  const attributesOf = (id: string) => records.get(id)?.attributes;
  return {
    register,
    remove: (id: string) => records.delete(id),
    has: (id: string) => records.has(id),
    attributes: attributesOf,
    vitals: (id: string): Readonly<Vitals> | undefined => records.get(id)?.vitals,
    combatProfile,
    applyBattleResult,
    heal,
    eat,
    restoreFull,
    tick,
    snapshot,
    /** Below half health: NPCs avoid joining battles and use bandages. */
    isWounded: (id: string) => {
      const record = records.get(id);
      return Boolean(record && ratio(record) < 0.5);
    },
    isFatigued: (id: string) => {
      const record = records.get(id);
      return Boolean(record && fatigued(record));
    },
    isHungry: (id: string) => {
      const record = records.get(id);
      return Boolean(record && record.vitals.satiety < HUNGRY_SATIETY);
    },
    speedFactor: (id: string) => {
      const record = records.get(id);
      return record
        ? speedFactorFor(
            record.attributes,
            loadOf(record).tier,
            fatigued(record),
            ARCHETYPES[record.kind].agility
          )
        : 1;
    },
    noticeRadius: (id: string) => {
      const a = attributesOf(id);
      return a ? noticeRadiusFor(a) : 8;
    },
    searchSeconds: (id: string) => {
      const record = records.get(id);
      return record ? searchSecondsOf(record) : 5;
    },
    findChance: (id: string) => {
      const record = records.get(id);
      return record ? findChanceOf(record) : 0.75;
    },
    practice,
    skillLevel: (id: string, skill: SkillId) => {
      const record = records.get(id);
      return record ? level(record, skill) : 0;
    },
    capacityGrams: (id: string) => {
      const a = attributesOf(id);
      return a ? capacityGramsFor(a) : undefined;
    }
  };
}
export type ActorStatsService = ReturnType<typeof createActorStatsService>;
