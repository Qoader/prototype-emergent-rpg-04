import { Graphics } from 'pixi.js';
import { TILE_SIZE } from './map';
import { SEARCH_DURATION_SECONDS, type InteractionState } from './interactions';
import type { Point } from './types';

const OVERLAY_COLOR = '#fff3b0';

/** Ring on the tile the player is walking to. Redrawn only when the destination changes. */
export function createDestinationMarker() {
  const view = new Graphics();
  let last: Point | null | undefined;
  const update = (destination: Readonly<Point> | null) => {
    if (last !== undefined && destination?.col === last?.col && destination?.row === last?.row)
      return;
    last = destination ? { ...destination } : null;
    view.clear();
    if (destination) view.circle(0, 0, 8).stroke({ color: OVERLAY_COLOR, width: 2, alpha: 0.9 });
    view.position.set(
      (destination?.col ?? 0) * TILE_SIZE + 24,
      (destination?.row ?? 0) * TILE_SIZE + 24
    );
  };
  return { view, update };
}

/** Arc above the player that fills while a search is in progress. */
export function createSearchProgressIndicator() {
  const view = new Graphics();
  let lastProgress = -1;
  const update = (
    interaction: Readonly<InteractionState>,
    position: Readonly<{ x: number; y: number }>
  ) => {
    const progress =
      interaction.kind === 'searching'
        ? Math.min(1, interaction.elapsed / SEARCH_DURATION_SECONDS)
        : -1;
    // The player cannot move while searching, so progress alone decides the arc.
    if (progress === lastProgress) return;
    lastProgress = progress;
    view.clear();
    if (progress < 0) return;
    view
      .arc(
        position.x * TILE_SIZE,
        position.y * TILE_SIZE - 18,
        12,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * progress
      )
      .stroke({ color: OVERLAY_COLOR, width: 3, alpha: 0.95 });
  };
  return { view, update };
}
