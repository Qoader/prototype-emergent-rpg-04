import { describe, expect, it } from 'vitest';
import { fullVitals, tickVitals, type Vitals } from './vitals';

const limits = { maxHp: 12, maxStamina: 20, staminaDrain: 1 };
const wounded = (overrides: Partial<Vitals> = {}): Vitals => ({
  ...fullVitals(limits),
  hp: 5,
  ...overrides
});

describe('vitals', () => {
  it('heals one hit point per ten seconds of rest', () => {
    const v = wounded();
    tickVitals(v, limits, 25, 'resting');
    expect(v.hp).toBe(7);
  });
  it('heals on schedule when rest arrives in one-second ticks', () => {
    const v = wounded();
    for (let i = 0; i < 10; i++) tickVitals(v, limits, 1, 'resting');
    expect(v.hp).toBe(6);
  });
  it('does not heal while walking or idle away from home', () => {
    const v = wounded();
    tickVitals(v, limits, 60, 'walking');
    tickVitals(v, limits, 60, 'idle');
    expect(v.hp).toBe(5);
  });
  it('loses satiety away from home and regains it at rest', () => {
    const v = wounded();
    tickVitals(v, limits, 150, 'walking');
    expect(v.satiety).toBeCloseTo(90);
    tickVitals(v, limits, 30, 'resting');
    expect(v.satiety).toBe(100);
  });
  it('drains stamina while walking, scaled by load, and recovers when idle', () => {
    const v = wounded();
    tickVitals(v, { ...limits, staminaDrain: 1.5 }, 10, 'walking');
    expect(v.stamina).toBeCloseTo(17);
    tickVitals(v, limits, 2, 'idle');
    expect(v.stamina).toBeCloseTo(18);
  });
  it('stops all regeneration while starving but never kills', () => {
    const v = wounded({ satiety: 0, stamina: 5 });
    tickVitals(v, limits, 600, 'idle');
    expect(v.stamina).toBe(5);
    expect(v.hp).toBe(5);
  });
});
