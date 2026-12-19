import { Graphics, type Container } from 'pixi.js';
import type { BattleState } from './battle/types';
import { BATTLE_TILE_SIZE, type BattleOverlayState } from './battleRendering';
import { drawCapturedTileAppearance } from './tileIllustration';
import type { Point, Tile } from './types';

const CELL = BATTLE_TILE_SIZE;
const BORDER_THICKNESS = 2;

/** Board layers bottom to top. Character sprites are added above all of them. */
const LAYER_ORDER = [
  'battle-grid',
  'battle-grid-lines',
  'battle-targets',
  'battle-focus',
  'battle-border'
] as const;
type LayerLabel = (typeof LAYER_ORDER)[number];

/** The stage's layer with `label`, created at its fixed depth on first use. */
function layer(stage: Container, label: LayerLabel): Graphics {
  const existing = stage.children.find((child) => child.label === label) as Graphics | undefined;
  if (existing) return existing.clear();
  const graphics = new Graphics();
  graphics.label = label;
  stage.addChildAt(graphics, LAYER_ORDER.indexOf(label));
  return graphics;
}

function drawTerrain(graphics: Graphics, state: BattleState) {
  const width = CELL * state.width;
  const height = CELL * state.height;
  graphics.rect(0, 0, width, height).fill({ color: '#000000', alpha: 0 });
  const appearance = state.scene?.appearance;
  if (!(appearance?.tile as Tile | undefined)) {
    graphics.rect(0, 0, width, height).fill({ color: '#263b45' });
    return;
  }
  for (let row = 0; row < state.height; row++)
    for (let col = 0; col < state.width; col++)
      drawCapturedTileAppearance(graphics, appearance!, { col, row });
}

function drawGridLines(graphics: Graphics, state: BattleState) {
  const width = CELL * state.width;
  const height = CELL * state.height;
  for (let col = 1; col < state.width; col++) graphics.rect(col * CELL, 0, 1, height);
  for (let row = 1; row < state.height; row++) graphics.rect(0, row * CELL, width, 1);
  graphics.fill({ color: '#536b58', alpha: 1 });
}

function drawCellBorder(graphics: Graphics, point: Point, color: string, inset = 0) {
  const x = point.col * CELL + inset;
  const y = point.row * CELL + inset;
  const size = CELL - inset * 2;
  const t = BORDER_THICKNESS;
  graphics
    .rect(x, y, size, t)
    .rect(x, y + size - t, size, t)
    .rect(x, y + t, t, size - t * 2)
    .rect(x + size - t, y + t, t, size - t * 2)
    .fill({ color, alpha: 1 });
}

function drawTargets(graphics: Graphics, overlay: BattleOverlayState) {
  for (const point of overlay.movementTargets) drawCellBorder(graphics, point, '#57b86b');
  // Red is last so it remains meaningful if a future ruleset permits overlap.
  for (const point of overlay.attackTargets) drawCellBorder(graphics, point, '#e36559');
}

function drawBoardOutline(graphics: Graphics, state: BattleState) {
  const width = CELL * state.width;
  const height = CELL * state.height;
  const t = BORDER_THICKNESS;
  graphics
    .rect(0, 0, width, t)
    .rect(0, height - t, width, t)
    .rect(0, 0, t, height)
    .rect(width - t, 0, t, height)
    .fill({ color: '#d4b56a' });
}

/** Redraws the battle board beneath the characters: terrain, grid, highlights and outline. */
export function drawBattleBoard(stage: Container, state: BattleState, overlay: BattleOverlayState) {
  drawTerrain(layer(stage, 'battle-grid'), state);
  drawGridLines(layer(stage, 'battle-grid-lines'), state);
  drawTargets(layer(stage, 'battle-targets'), overlay);
  const focus = layer(stage, 'battle-focus');
  if (overlay.keyboardFocus) drawCellBorder(focus, overlay.keyboardFocus, '#ffffff', 4);
  drawBoardOutline(layer(stage, 'battle-border'), state);
}
