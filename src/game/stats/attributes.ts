import { seededRandom } from '../seededRandom';

/** Every kind of world actor that carries stats. */
export type ActorKind = 'player' | 'adventurer' | 'goblin';

/**
 * Base attributes. `courage` is a disposition read only by NPC decisions
 * (battle nerve); the player's value never forces anything.
 */
export type Attributes = {
  might: number;
  agility: number;
  wits: number;
  grit: number;
  courage: number;
};

/**
 * Archetype values are chosen so the derived numbers reproduce the original
 * per-side battle constants (player 4 ATK / 12 HP, goblin 3 ATK / 8 HP, 3 MP)
 * and the original perception radius (8 tiles) and search timing (5 s, 75%).
 */
export const ARCHETYPES: Readonly<Record<ActorKind, Readonly<Attributes>>> = {
  player: { might: 5, agility: 5, wits: 5, grit: 5, courage: 0 },
  adventurer: { might: 5, agility: 5, wits: 4, grit: 6, courage: 0 },
  goblin: { might: 3, agility: 6, wits: 4, grit: 3, courage: -1 }
};

const ATTRIBUTE_KEYS = ['might', 'agility', 'wits', 'grit', 'courage'] as const;

/**
 * An actor's attributes: its archetype, plus a seeded −1…+1 per attribute for
 * NPCs when `variation` is on. The player never varies. Core attributes stay ≥ 1.
 */
export function rollAttributes(
  kind: ActorKind,
  id: string,
  seed: number,
  variation: boolean
): Attributes {
  const base = { ...ARCHETYPES[kind] };
  if (!variation || kind === 'player') return base;
  const random = seededRandom(seed, `stats:${id}`);
  for (const key of ATTRIBUTE_KEYS) {
    const delta = Math.floor(random() * 3) - 1;
    base[key] = key === 'courage' ? base[key] + delta : Math.max(1, base[key] + delta);
  }
  return base;
}
