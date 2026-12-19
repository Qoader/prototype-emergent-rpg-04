/** FNV-1a hash of `text`, mixed with `seed`. Stable across runs and platforms. */
export function hashString(seed: number, text: string): number {
  let value = (seed ^ 2166136261) >>> 0;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0;
  return value;
}

/**
 * A deterministic random stream in [0, 1) for one named consumer. Each id gets
 * its own stream, so adding a consumer never shifts another one's rolls.
 */
export function seededRandom(seed: number, id: string): () => number {
  let value = hashString(seed, id);
  return () => {
    const [next, roll] = stepRandom(value);
    value = next;
    return roll;
  };
}

/**
 * One step of the stream as a pure function of a uint32 state, for state that
 * must stay serializable (battle rolls): returns the next state and a roll in [0, 1).
 */
export function stepRandom(state: number): [next: number, roll: number] {
  let value = Math.imul(state ^ (state >>> 15), 2246822519) >>> 0;
  value = Math.imul(value ^ (value >>> 13), 3266489917) >>> 0;
  return [value, ((value ^ (value >>> 16)) >>> 0) / 0x100000000];
}
