import { reachable } from './battle/grid';
import { canAttack } from './battle/legality';
import type { BattleState } from './battle/types';
import type { Point } from './types';
import { tileKey } from './worldCoordinates';

export type BattlePlayerOptions = {
  /** The player may issue a command right now. */
  canAct: boolean;
  /** Every tile the player could walk to this turn, keyed by `tileKey`, with its MP cost. */
  reachableCells: Map<string, { point: Point; distance: number }>;
  movementTargets: Point[];
  attackTargets: Point[];
  movementTargetKeys: Set<string>;
  attackTargetKeys: Set<string>;
};

/** What the battle screen should offer the player, derived from a snapshot. */
export function battlePlayerOptions(
  battle: BattleState | null,
  busy: boolean
): BattlePlayerOptions {
  const player = battle?.combatants.player;
  const canAct = Boolean(
    battle &&
    player &&
    player.hp > 0 &&
    !battle.outcome &&
    battle.activeId === 'player' &&
    !busy &&
    !battle.visual?.[battle.activeId]?.moving
  );
  const reachableCells = battle && player ? reachable(battle, 'player') : new Map();
  const movementTargets =
    battle && canAct
      ? [...reachableCells.values()].filter((cell) => cell.distance > 0).map((cell) => cell.point)
      : [];
  const attackTargets =
    battle && canAct
      ? Object.values(battle.combatants)
          .filter(
            (combatant) => combatant.side === 'goblin' && canAttack(battle, 'player', combatant.id)
          )
          .map((combatant) => combatant.position)
      : [];
  return {
    canAct,
    reachableCells,
    movementTargets,
    attackTargets,
    movementTargetKeys: new Set(movementTargets.map(tileKey)),
    attackTargetKeys: new Set(attackTargets.map(tileKey))
  };
}

/** The first living goblin, shown in the header and targeted by default. */
export const leadEnemy = (battle: BattleState | null) =>
  battle
    ? Object.values(battle.combatants).find((c) => c.side === 'goblin' && c.hp > 0)
    : undefined;
