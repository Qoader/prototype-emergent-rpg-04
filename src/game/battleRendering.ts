import type { Facing } from './movement';
import type { BattleCombatant, BattleState } from './battle/types';
import type { Point } from './types';

export const BATTLE_TILE_SIZE = 48;
/** Artwork is authored in CSS pixels: never shrink it to fit the board. */
export const BATTLE_SCALE = 1;
export const BATTLE_FOOT_INSET = 5;
/** Empty drawing space for feet-anchored artwork that overhangs a board edge. */
export const BATTLE_RENDER_PADDING = 8;

/** Ephemeral UI decoration; deliberately kept out of combat state and saves. */
export type BattleOverlayState = {
  movementTargets: readonly Point[];
  attackTargets: readonly Point[];
  keyboardFocus: Point | null;
};

export const EMPTY_BATTLE_OVERLAY: BattleOverlayState = {
  movementTargets: [],
  attackTargets: [],
  keyboardFocus: null
};

export type BattleVisualPose = {
  x: number;
  y: number;
  facing: Facing;
  moving: boolean;
  elapsed?: number;
};

export const boardPixelSize = (state: Pick<BattleState, 'width' | 'height'>) => ({
  width: state.width * BATTLE_TILE_SIZE,
  height: state.height * BATTLE_TILE_SIZE
});

export const battleSurfacePixelSize = (state: Pick<BattleState, 'width' | 'height'>) => {
  const board = boardPixelSize(state);
  return {
    width: board.width + BATTLE_RENDER_PADDING * 2,
    height: board.height + BATTLE_RENDER_PADDING * 2
  };
};

export function combatantPose(state: BattleState, combatant: BattleCombatant): BattleVisualPose {
  const visual = state.visual?.[combatant.id];
  return {
    x: visual?.x ?? combatant.position.col + 0.5,
    y: visual?.y ?? combatant.position.row + 0.5,
    facing: visual?.facing ?? 'south',
    moving: visual?.moving ?? false,
    elapsed: visual?.elapsed
  };
}

export function spriteFootPosition(pose: BattleVisualPose) {
  return {
    // Quantize only the final display position. Simulation coordinates remain
    // fractional so movement timing and routes do not accumulate rounding error.
    x: Math.round(pose.x * BATTLE_TILE_SIZE),
    y: Math.round((pose.y + 0.5) * BATTLE_TILE_SIZE - BATTLE_FOOT_INSET)
  };
}

/**
 * Walking is driven by the battle playback clock. Idle animation belongs to
 * the renderer, because a stationary battle snapshot need not change.
 */
export const animationFrame = (pose: BattleVisualPose, idleElapsedSeconds = 0) =>
  pose.moving ? Math.floor((pose.elapsed ?? 0) * 10) % 4 : Math.floor(idleElapsedSeconds * 2) % 2;
