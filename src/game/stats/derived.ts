import type { Attributes } from './attributes';

export type LoadTier = 'light' | 'burdened' | 'heavy';

/** Fraction of capacity below which a tier applies. */
const LOAD_THRESHOLDS = { light: 0.5, burdened: 0.85 } as const;
const LOAD_EFFECTS: Record<LoadTier, { mpPenalty: number; speed: number; staminaDrain: number }> = {
  light: { mpPenalty: 0, speed: 1, staminaDrain: 1 },
  burdened: { mpPenalty: 1, speed: 0.8, staminaDrain: 1 },
  heavy: { mpPenalty: 2, speed: 0.6, staminaDrain: 1.5 }
};

/** Stamina below this fraction of its maximum slows its owner. */
export const FATIGUE_THRESHOLD = 0.3;
const FATIGUE_SPEED = 0.75;

export const attackFor = (a: Pick<Attributes, 'might'>) => 2 + Math.floor(a.might / 2);
export const maxHpFor = (a: Pick<Attributes, 'grit'>) => 2 + 2 * a.grit;
export const maxApFor = () => 1;
export const baseMpFor = (a: Pick<Attributes, 'agility'>) => Math.floor((a.agility + 1) / 2);
export const initiativeFor = (a: Pick<Attributes, 'agility' | 'wits'>) => a.agility + a.wits;
/** How far (in tiles) an actor notices battles and, for goblins, prey. */
export const noticeRadiusFor = (a: Pick<Attributes, 'wits'>) => 4 + a.wits;
export const searchSecondsFor = (a: Pick<Attributes, 'wits'>) => 50 / (5 + a.wits);
export const findChanceFor = (a: Pick<Attributes, 'wits'>) =>
  Math.min(0.95, Math.max(0.05, 0.5 + 0.05 * a.wits));
export const capacityGramsFor = (a: Pick<Attributes, 'might'>) => 10000 + 4000 * a.might;
export const maxStaminaFor = (a: Pick<Attributes, 'grit'>) => 10 + 2 * a.grit;
export const maxNerveFor = (a: Pick<Attributes, 'grit' | 'courage'>) =>
  Math.max(1, 2 + a.grit + a.courage);

/**
 * Chance that an attack lands, from the attacker's and defender's agility.
 * `skillBonus` is the attacker's Melee bonus minus the defender's Evasion bonus.
 */
export const hitChance = (attackerAgility: number, defenderAgility: number, skillBonus = 0) =>
  Math.min(0.95, Math.max(0.5, 0.8 + 0.05 * (attackerAgility - defenderAgility) + skillBonus));

export function loadTier(weightGrams: number, capacityGrams: number): LoadTier {
  if (capacityGrams <= 0) return 'heavy';
  const fraction = weightGrams / capacityGrams;
  return fraction < LOAD_THRESHOLDS.light
    ? 'light'
    : fraction < LOAD_THRESHOLDS.burdened
      ? 'burdened'
      : 'heavy';
}
export const loadEffects = (tier: LoadTier) => LOAD_EFFECTS[tier];

/** Battle movement points after the load penalty; never below 1. */
export const maxMpFor = (a: Pick<Attributes, 'agility'>, tier: LoadTier = 'light') =>
  Math.max(1, baseMpFor(a) - LOAD_EFFECTS[tier].mpPenalty);

/**
 * Multiplier on world walking speed. Agility counts relative to the actor's
 * archetype (`baseAgility`): each kind keeps its own base pace, and only an
 * individual's deviation from it speeds it up or slows it down.
 */
export function speedFactorFor(
  a: Pick<Attributes, 'agility'>,
  tier: LoadTier = 'light',
  fatigued = false,
  baseAgility = 5
) {
  return (
    (1 + 0.05 * (a.agility - baseAgility)) *
    LOAD_EFFECTS[tier].speed *
    (fatigued ? FATIGUE_SPEED : 1)
  );
}
