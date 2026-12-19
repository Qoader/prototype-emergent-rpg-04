import type { Facing } from './movement';
import type { NpcState } from './npcBattleCommitment';
import type { Point } from './types';

export type ActorVisitor = (
  id: string,
  tile: Readonly<Point>,
  position: Readonly<{ x: number; y: number }>,
  facing: Facing,
  walking: boolean
) => void;

/** Roster reads and removal shared by NPC simulations. */
export function createNpcRoster<S extends NpcState>(states: S[]) {
  /** Allocation-free read of live actor state; callers must not retain or mutate the values. */
  const forEachActor = (visit: ActorVisitor) => {
    for (const state of states)
      visit(
        state.id,
        state.movement.tile,
        state.movement.position,
        state.movement.facing,
        state.movement.route.length > 0
      );
  };
  const remove = (id: string) => {
    const index = states.findIndex((state) => state.id === id);
    if (index < 0) return false;
    states.splice(index, 1);
    return true;
  };
  return { forEachActor, remove };
}
