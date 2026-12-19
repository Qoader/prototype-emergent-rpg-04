/** Condition that persists across the world and battles. */
export type Vitals = {
  hp: number;
  stamina: number;
  /** 0 (starving) … SATIETY_MAX (fed). */
  satiety: number;
  /** Fractional progress toward the next regenerated hit point. */
  regen: number;
};
/** What an actor is doing between two vitals ticks. */
export type Activity = 'walking' | 'idle' | 'resting';
export type VitalLimits = { maxHp: number; maxStamina: number; staminaDrain: number };

export const SATIETY_MAX = 100;
/** Below this an actor eats a ration if it carries one. */
export const HUNGRY_SATIETY = 40;
export const RATION_SATIETY = 50;
export const BANDAGE_HEAL = 4;
/** World seconds of resting per regenerated hit point. */
const SECONDS_PER_HP = 10;
/** World seconds per point of satiety lost. */
const SECONDS_PER_SATIETY = 15;
/** Satiety regained per second while resting at home, where meals are free. */
const HOME_SATIETY_PER_SECOND = 1 / 3;
const STAMINA_PER_SECOND: Record<Activity, number> = { walking: -0.2, idle: 0.5, resting: 1 };

export const fullVitals = (limits: Pick<VitalLimits, 'maxHp' | 'maxStamina'>): Vitals => ({
  hp: limits.maxHp,
  stamina: limits.maxStamina,
  satiety: SATIETY_MAX,
  regen: 0
});
export const isStarving = (v: Pick<Vitals, 'satiety'>) => v.satiety <= 0;

const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));

/**
 * Advances vitals by `seconds` of `activity`. Resting (idle at home) heals and
 * feeds; starvation stops all regeneration but never reduces hit points.
 */
export function tickVitals(v: Vitals, limits: VitalLimits, seconds: number, activity: Activity) {
  const dt = Math.max(0, seconds);
  const starving = isStarving(v);
  const resting = activity === 'resting';
  v.satiety = clamp(
    v.satiety + (resting ? HOME_SATIETY_PER_SECOND * dt : -dt / SECONDS_PER_SATIETY),
    SATIETY_MAX
  );
  const rate = STAMINA_PER_SECOND[activity];
  const change = rate < 0 ? rate * limits.staminaDrain : starving ? 0 : rate;
  v.stamina = clamp(v.stamina + change * dt, limits.maxStamina);
  if (resting && !starving && v.hp < limits.maxHp) {
    v.regen += dt / SECONDS_PER_HP;
    // Tolerance: ten 0.1 increments sum to 0.999…, which must still heal.
    const whole = Math.floor(v.regen + 1e-9);
    v.hp = Math.min(limits.maxHp, v.hp + whole);
    v.regen = Math.max(0, v.regen - whole);
  } else v.regen = 0;
}
