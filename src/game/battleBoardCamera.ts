import { inFight } from './battle/presence';
import type { BattleState } from './battle/types';
import { BATTLE_RENDER_PADDING, BATTLE_TILE_SIZE } from './battleRendering';

export type PixelSize = { width: number; height: number };
export type CameraOffset = { x: number; y: number };

export function clampBattleCameraAxis(
  requested: number,
  viewportExtent: number,
  surfaceExtent: number
) {
  if (viewportExtent >= surfaceExtent) return Math.round((viewportExtent - surfaceExtent) / 2);
  const clamped = Math.max(viewportExtent - surfaceExtent, Math.min(0, Math.round(requested)));
  return Object.is(clamped, -0) ? 0 : clamped;
}

/** Moves one axis only as much as needed to reveal an interval in surface space. */
export function revealBattleCameraAxis(
  camera: number,
  viewportExtent: number,
  surfaceExtent: number,
  targetStart: number,
  targetEnd: number
) {
  let requested = camera;
  if (targetEnd - targetStart > viewportExtent)
    requested = viewportExtent / 2 - (targetStart + targetEnd) / 2;
  else {
    const visibleStart = -camera;
    const visibleEnd = visibleStart + viewportExtent;
    if (targetStart < visibleStart) requested = -targetStart;
    else if (targetEnd > visibleEnd) requested = viewportExtent - targetEnd;
  }
  return clampBattleCameraAxis(requested, viewportExtent, surfaceExtent);
}

/** Surface-space interval of one board cell, widened by the render padding on both sides. */
export function battleCellRevealInterval(index: number, surfaceExtent: number) {
  const start = BATTLE_RENDER_PADDING + index * BATTLE_TILE_SIZE;
  return {
    start: Math.max(0, start - BATTLE_RENDER_PADDING),
    end: Math.min(surfaceExtent, start + BATTLE_TILE_SIZE + BATTLE_RENDER_PADDING)
  };
}

/** Unclamped camera offset that centers the bounding box of living combatants, if any. */
export function battleCameraCenteredOnCombatants(
  state: Pick<BattleState, 'combatants'>,
  viewport: { width: number; height: number }
): { x: number; y: number } | undefined {
  const actors = Object.values(state.combatants).filter(inFight);
  if (!actors.length) return undefined;
  const left = Math.min(...actors.map((c) => c.position.col));
  const right = Math.max(...actors.map((c) => c.position.col + 1));
  const top = Math.min(...actors.map((c) => c.position.row));
  const bottom = Math.max(...actors.map((c) => c.position.row + 1));
  return {
    x: viewport.width / 2 - (BATTLE_RENDER_PADDING + ((left + right) / 2) * BATTLE_TILE_SIZE),
    y: viewport.height / 2 - (BATTLE_RENDER_PADDING + ((top + bottom) / 2) * BATTLE_TILE_SIZE)
  };
}

/**
 * The battle board's pan offset inside its viewport. Every change is clamped
 * so the padded surface stays in view, or is centred when it fits.
 */
export function createBattleBoardCamera() {
  let x = 0;
  let y = 0;
  let surface: PixelSize = { width: 0, height: 0 };
  const clamp = (viewport: PixelSize) => {
    x = clampBattleCameraAxis(x, viewport.width, surface.width);
    y = clampBattleCameraAxis(y, viewport.height, surface.height);
  };
  return {
    position: (): CameraOffset => ({ x, y }),
    /** The padded drawing surface the camera pans over. */
    setSurface: (size: PixelSize) => {
      surface = size;
    },
    moveTo: (offset: CameraOffset, viewport: PixelSize) => {
      ({ x, y } = offset);
      clamp(viewport);
    },
    /** Frames the living combatants. */
    center: (battle: Pick<BattleState, 'combatants'>, viewport: PixelSize) => {
      const centered = battleCameraCenteredOnCombatants(battle, viewport);
      if (centered) ({ x, y } = centered);
      clamp(viewport);
    },
    /** Pans just enough to show the cell at `index` of a board `columns` wide. */
    revealCell: (index: number, columns: number, viewport: PixelSize) => {
      const col = battleCellRevealInterval(index % columns, surface.width);
      const row = battleCellRevealInterval(Math.floor(index / columns), surface.height);
      x = revealBattleCameraAxis(x, viewport.width, surface.width, col.start, col.end);
      y = revealBattleCameraAxis(y, viewport.height, surface.height, row.start, row.end);
    },
    /** Keeps the surface point at the viewport's centre in place when the viewport resizes. */
    resize: (previous: PixelSize, next: PixelSize) => {
      x = next.width / 2 - (previous.width / 2 - x);
      y = next.height / 2 - (previous.height / 2 - y);
      clamp(next);
    }
  };
}
export type BattleBoardCamera = ReturnType<typeof createBattleBoardCamera>;
