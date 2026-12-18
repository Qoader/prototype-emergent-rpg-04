import { advanceMovement, createMovement, type Movement } from './movement';
import type { BattleEvent, BattleState } from './battle/types';
import type { BattleId } from './worldBattles';

export type BattleMoveEvent = Extract<BattleEvent, { kind: 'move' }>;
const PLAYBACK_TILES_PER_SECOND = 6;

/**
 * Visual replay of one committed battle move. Rules state is already final
 * when playback starts; this only decides where the mover is drawn.
 */
export function createBattlePlayback() {
  let current:
    { battleId: BattleId; actorId: string; movement: Movement; elapsed: number } | undefined;
  return {
    begin(battleId: BattleId, move: BattleMoveEvent) {
      const movement = createMovement(move.from);
      // The engine's route is authoritative: replay it segment-by-segment so a
      // visual never cuts through an obstacle or a corner.
      movement.route = move.path.slice(1);
      movement.destination = move.to;
      current = { battleId, actorId: move.actorId, movement, elapsed: 0 };
    },
    /** True while any battle is replaying a move. */
    isActive: () => current !== undefined,
    isShowing: (battleId: BattleId | undefined) =>
      current !== undefined && current.battleId === battleId,
    /** Advances the replay; returns true when it finished during this call. */
    advance(seconds: number): boolean {
      if (!current) return false;
      current.elapsed += seconds;
      advanceMovement(current.movement, seconds, PLAYBACK_TILES_PER_SECOND);
      if (current.movement.route.length) return false;
      current = undefined;
      return true;
    },
    /** The mover's on-screen pose for a battle snapshot, if it is replaying. */
    poseFor(battleId: BattleId | undefined): BattleState['visual'] | undefined {
      if (!current || current.battleId !== battleId) return undefined;
      const { movement } = current;
      return {
        [current.actorId]: {
          x: movement.position.x,
          y: movement.position.y,
          facing: movement.facing,
          moving: movement.route.length > 0,
          elapsed: current.elapsed
        }
      };
    }
  };
}
export type BattlePlayback = ReturnType<typeof createBattlePlayback>;
