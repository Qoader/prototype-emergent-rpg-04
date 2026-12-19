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
  'attack' | 'maxHp' | 'hp' | 'maxAp' | 'maxMp' | 'agility' | 'wits' | 'maxNerve' | 'stamina'
>;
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
  starving: boolean;
  fatigued: boolean;
};
type ActorRecord = { id: string; kind: ActorKind; attributes: Attributes; vitals: Vitals };
type StatsOptions = {
  seed: number;
  /** Seeded per-NPC attribute variation; off for deterministic fixtures. */
  variation?: boolean;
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
  const loadOf = (record: ActorRecord): LoadSnapshot => {
    const load = options.load?.(record.id);
    const capacityGrams = load?.capacityGrams ?? capacityGramsFor(record.attributes);
    const weightGrams = load?.weightGrams ?? 0;
    return { weightGrams, capacityGrams, tier: loadTier(weightGrams, capacityGrams) };
  };
  const limitsOf = (record: ActorRecord) => ({
    maxHp: maxHpFor(record.attributes),
    maxStamina: maxStaminaFor(record.attributes),
    staminaDrain: loadEffects(loadOf(record).tier).staminaDrain
  });
  const fatigued = (record: ActorRecord) =>
    record.vitals.stamina < maxStaminaFor(record.attributes) * FATIGUE_THRESHOLD;

  const ratio = (record: ActorRecord) => record.vitals.hp / maxHpFor(record.attributes);

  const register = (id: string, kind: ActorKind) => {
    const attributes = rollAttributes(kind, id, options.seed, options.variation ?? true);
    const record: ActorRecord = {
      id,
      kind,
      attributes,
      vitals: fullVitals({ maxHp: maxHpFor(attributes), maxStamina: maxStaminaFor(attributes) })
    };
    records.set(id, record);
    return record;
  };
  const combatProfile = (id: string, kind: ActorKind): CombatProfile => {
    const record = records.get(id);
    if (!record) return archetypeProfile(kind);
    const a = effective(record);
    return {
      attack: attackFor(a),
      maxHp: maxHpFor(a),
      hp: Math.max(1, Math.min(maxHpFor(a), record.vitals.hp)),
      maxAp: maxApFor(),
      maxMp: maxMpFor(a, loadOf(record).tier),
      agility: a.agility,
      wits: a.wits,
      maxNerve: maxNerveFor(a),
      stamina: record.vitals.stamina
    };
  };
  /** Writes a surviving combatant's condition back to the world. */
  const applyBattleResult = (combatant: Pick<BattleCombatant, 'id' | 'hp' | 'stamina'>) => {
    const record = records.get(combatant.id);
    if (!record || combatant.hp <= 0) return;
    record.vitals.hp = Math.min(maxHpFor(record.attributes), combatant.hp);
    record.vitals.stamina = Math.max(0, combatant.stamina);
  };
  /** Heals up to max; returns the hit points actually restored. */
  const heal = (id: string, amount: number) => {
    const record = records.get(id);
    if (!record) return 0;
    const before = record.vitals.hp;
    record.vitals.hp = Math.min(maxHpFor(record.attributes), before + amount);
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
        record.vitals.hp = Math.min(maxHpFor(record.attributes), record.vitals.hp + BANDAGE_HEAL);
    }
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
        attack: attackFor(a),
        maxHp: maxHpFor(a),
        maxAp: maxApFor(),
        maxMp: maxMpFor(a, load.tier),
        maxStamina: maxStaminaFor(a),
        initiative: initiativeFor(a),
        noticeRadius: noticeRadiusFor(a),
        searchSeconds: searchSecondsFor(a),
        capacityGrams: capacityGramsFor(record.attributes)
      },
      vitals: {
        hp: record.vitals.hp,
        stamina: Math.round(record.vitals.stamina * 10) / 10,
        satiety: Math.round(record.vitals.satiety),
        satietyMax: SATIETY_MAX
      },
      load,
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
      const a = attributesOf(id);
      return a ? searchSecondsFor(a) : 5;
    },
    findChance: (id: string) => {
      const a = attributesOf(id);
      return a ? findChanceFor(a) : 0.75;
    },
    capacityGrams: (id: string) => {
      const a = attributesOf(id);
      return a ? capacityGramsFor(a) : undefined;
    }
  };
}
export type ActorStatsService = ReturnType<typeof createActorStatsService>;
