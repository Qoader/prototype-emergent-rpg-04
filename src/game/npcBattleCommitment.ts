import type { ApproachEdge } from './battle/reinforcements';
import { advanceMovement, type Movement } from './movement';
import type { Point } from './types';

/** An NPC's tie to one battle: walking toward it, or standing on its tile. */
export type BattleCommitment = {
  battleId?: string;
  destination: Point;
  arrived: boolean;
  approachEdge: ApproachEdge;
};
export type BattleResponseSnapshot = {
  id: string;
  battleId?: string;
  arrived: boolean;
  approachEdge: ApproachEdge;
};
/** Fields every NPC simulation state shares. */
export type NpcState = { id: string; movement: Movement; battle: BattleCommitment | null };

/** Tiles per second while walking to a battle. */
const BATTLE_TRAVEL_SPEED = 5;
/** Longest supplied route an NPC will accept when answering a battle. */
const MAX_RESPONSE_STEPS = 64;

/** The battlefield edge an NPC enters from, judged by its last step onto the battle tile. */
export function approachEdgeFromStep(
  before: Readonly<Point>,
  after: Readonly<Point>
): ApproachEdge {
  const dx = after.col - before.col;
  const dy = after.row - before.row;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'west' : 'east';
  return dy >= 0 ? 'north' : 'south';
}

/** Walks a committed NPC toward its battle and records its arrival edge. */
export function advanceTowardBattle(state: NpcState, dt: number, speedFactor = 1) {
  const commitment = state.battle;
  if (!commitment || commitment.arrived) return;
  const before = { ...state.movement.tile };
  advanceMovement(state.movement, dt, BATTLE_TRAVEL_SPEED * speedFactor);
  if (state.movement.route.length) return;
  commitment.arrived = true;
  commitment.approachEdge = approachEdgeFromStep(before, state.movement.tile);
}

type CommitmentHooks<S extends NpcState> = {
  /** Edge used when the NPC is already on the battle tile and never steps. */
  defaultEdge: ApproachEdge;
  /** Replaces the NPC's route; simulations may track extra route state. */
  setRoute: (state: S, route: Point[], destination: Point | null) => void;
  /** Sends an NPC that fought (or waited on the tile) back to where it belongs. */
  returnHome: (state: S) => void;
};

/**
 * The battle-facing API of an NPC simulation. The world battle registry
 * decides who joins which battle; this only moves and freezes the NPCs.
 */
export function createBattleCommitments<S extends NpcState>(
  states: readonly S[],
  hooks: CommitmentHooks<S>
) {
  const find = (id: string) => states.find((state) => state.id === id);
  const battleResponses = (): BattleResponseSnapshot[] =>
    states.flatMap((state) =>
      state.battle
        ? [
            {
              id: state.id,
              battleId: state.battle.battleId,
              arrived: state.battle.arrived,
              approachEdge: state.battle.approachEdge
            }
          ]
        : []
    );
  /** Commits a free NPC to walk `route` to a battle. False if busy, unknown, or too far. */
  const respondToBattleFor = (id: string, battleId: string, destination: Point, route: Point[]) => {
    const state = find(id);
    if (!state || state.battle || route.length > MAX_RESPONSE_STEPS) return false;
    hooks.setRoute(state, route, destination);
    state.battle = {
      battleId,
      destination: { ...destination },
      arrived: route.length === 0,
      approachEdge: hooks.defaultEdge
    };
    return true;
  };
  /** Freezes one NPC where it stands as a battle participant. */
  const holdForBattle = (id: string) => {
    const state = find(id);
    if (!state) return false;
    hooks.setRoute(state, [], null);
    state.battle = {
      destination: { ...state.movement.tile },
      arrived: true,
      approachEdge: hooks.defaultEdge
    };
    return true;
  };
  /** Frees one NPC in place, for battles that end while others continue. */
  const releaseBattle = (id: string) => {
    const state = find(id);
    if (!state?.battle) return false;
    state.battle = null;
    return true;
  };
  /** Frees one NPC that fled a battle and sends it home to recover. */
  const retreatFromBattle = (id: string) => {
    const state = find(id);
    if (!state?.battle) return false;
    state.battle = null;
    hooks.returnHome(state);
    return true;
  };
  /** Frees every NPC once no battle remains. Arrived NPCs go home; travelers carry on. */
  const clearBattleResponses = () => {
    for (const state of states)
      if (state.battle) {
        if (state.battle.arrived) hooks.returnHome(state);
        state.battle = null;
      }
  };
  return {
    battleResponses,
    respondToBattleFor,
    holdForBattle,
    releaseBattle,
    retreatFromBattle,
    clearBattleResponses
  };
}
