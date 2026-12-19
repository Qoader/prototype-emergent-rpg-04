import type { Point } from '../types';
import { archetypeProfile, type CombatProfile } from '../stats/actorStats';
import type { BattleCombatant } from './types';
export const BATTLE_GRID = { width: 10, height: 10 } as const;
const statsOf = ({ attack, maxHp, maxAp, maxMp }: CombatProfile) => ({
  attack,
  maxHp,
  maxAp,
  maxMp
});
/** Archetype battle stats, for callers and tests without a stats record. */
export const PLAYER_BATTLE_STATS = statsOf(archetypeProfile('player'));
export const GOBLIN_BATTLE_STATS = statsOf(archetypeProfile('goblin'));
export const createCombatant = (
  id: string,
  side: 'player' | 'goblin',
  position: Point,
  kind: BattleCombatant['kind'] = side === 'goblin'
    ? 'goblin'
    : id === 'player'
      ? 'player'
      : 'adventurer',
  profile: CombatProfile = archetypeProfile(kind === 'adventurer' ? 'player' : kind)
): BattleCombatant => ({
  id,
  side,
  kind,
  control: kind === 'player' ? 'human' : 'ai',
  eligibleFromRound: 1,
  position: { ...position },
  ...profile,
  ap: profile.maxAp,
  mp: profile.maxMp,
  nerve: profile.maxNerve
});
