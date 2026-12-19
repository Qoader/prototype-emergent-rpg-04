import type { CapturedTileAppearance, Point } from '../types';
import type { Facing } from '../movement';

export type BattleSide = 'player' | 'goblin';
export type BattleCombatant = {
  id: string;
  side: BattleSide;
  /** Identity and control are intentionally separate from allegiance. */
  kind: 'player' | 'adventurer' | 'goblin';
  control: 'human' | 'ai';
  /** A reinforcement may be targeted before it may take a turn. */
  eligibleFromRound: number;
  position: Point;
  attack: number;
  maxHp: number;
  hp: number;
  maxAp: number;
  ap: number;
  maxMp: number;
  mp: number;
  /** Drives hit and dodge chances. */
  agility: number;
  wits: number;
  /** Melee skill: added to this combatant's hit chance. Absent counts as 0. */
  hitBonus?: number;
  /** Evasion skill: subtracted from attackers' hit chance. Absent counts as 0. */
  dodgeBonus?: number;
  /** Persistent stamina carried in from the world; attacks spend it. */
  stamina: number;
  /** Morale: an AI combatant at 0 tries to leave the battle. */
  nerve: number;
  maxNerve: number;
  /** Left the battlefield from an edge cell; out of the fight but alive. */
  fled?: boolean;
};
export type BattleOutcome = 'victory' | 'defeat';
/** How a battle ended for the player: 'escaped' only labels a result screen. */
export type BattleResultOutcome = BattleOutcome | 'escaped';
export type BattleNotice = { message: string; revision: number; role: 'status' };
export type BattleState = {
  width: number;
  height: number;
  combatants: Record<string, BattleCombatant>;
  turnOrder: string[];
  activeId: string;
  turn: number;
  outcome: BattleResultOutcome | null;
  phase: 'acting' | 'between-turns' | 'finished';
  log: BattleEvent[];
  /** Seeded uint32 state for hit rolls. Absent: every attack hits (scripted fixtures). */
  rng?: number;
  /** Immutable terrain captured at encounter start (rendering may repeat it). */
  scene?: BattleScene;
  visual?: Record<
    string,
    { x: number; y: number; facing: Facing; moving: boolean; elapsed?: number }
  >;
};
export type BattleScene = {
  appearance: CapturedTileAppearance;
};
export type BattleCommand =
  | { kind: 'move'; actorId: string; destination: Point }
  | { kind: 'attack'; actorId: string; targetId: string }
  | { kind: 'flee'; actorId: string }
  | { kind: 'end-turn'; actorId: string };
export type BattleEvent =
  | { kind: 'move'; actorId: string; from: Point; to: Point; cost: number; path: Point[] }
  | {
      kind: 'attack';
      actorId: string;
      targetId: string;
      /** False when the target dodged; a miss deals no damage but still spends the AP. */
      hit: boolean;
      damage: number;
      remainingHp: number;
    }
  | { kind: 'turn-start'; actorId: string; turn: number }
  | {
      kind: 'turn-ended';
      actorId: string;
      turn: number;
      reason: 'manual' | 'exhausted' | 'battle-finished' | 'fled';
    }
  | { kind: 'combatant-joined'; actorId: string; position: Point; eligibleFromRound: number }
  | { kind: 'fled'; actorId: string }
  | { kind: 'finished'; outcome: BattleOutcome };
export type BattleTransition =
  { state: BattleState; events: BattleEvent[] } | { state: BattleState; error: string; events: [] };
