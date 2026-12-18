import { Graphics, type Container } from 'pixi.js';
import { CHUNK_SIZE, chunkRangeForViewport, tileAt, TILE_SIZE } from './map';
import type { WorldMap } from './types';
import type { TileStore } from './tileStore';
import { createChunkResourceRegistry } from './chunkResources';
import {
  drawTileGround,
  drawTileOverhang,
  fortificationOrientation,
  fortificationSectionZIndex,
  overhangZIndex
} from './tileIllustration';

const OVERHANG_KINDS = new Set(['forest', 'rock', 'hill', 'wall', 'gate', 'tower']);
/** Chunks in the guard ring are off-screen prefetch: build them a few per
 * frame so crossing a chunk boundary does not build a whole row at once. */
const PREFETCH_CHUNKS_PER_FRAME = 1;

const chunkId = (chunkCol: number, chunkRow: number) => `${chunkCol},${chunkRow}`;

/** Landmarks and nests are static: index them by chunk once instead of
 * scanning every one for each streamed chunk. */
function indexByChunk<T extends { col: number; row: number }>(values: readonly T[]) {
  const index = new Map<string, T[]>();
  for (const value of values) {
    const id = chunkId(Math.floor(value.col / CHUNK_SIZE), Math.floor(value.row / CHUNK_SIZE));
    const list = index.get(id);
    if (list) list.push(value);
    else index.set(id, [value]);
  }
  return index;
}

function drawLandmark(feature: { col: number; row: number }) {
  const x = feature.col * TILE_SIZE + 24;
  const y = feature.row * TILE_SIZE + 24;
  const landmark = new Graphics()
    .rect(x - 4, y - 18, 8, 36)
    .fill('#d5c294')
    .circle(x, y - 20, 8)
    .fill('#d5c294');
  landmark.zIndex = feature.row * TILE_SIZE + TILE_SIZE;
  return landmark;
}

function drawNestCamp(nest: { col: number; row: number }) {
  const x = nest.col * TILE_SIZE + 24;
  const y = nest.row * TILE_SIZE + 24;
  const camp = new Graphics()
    .ellipse(x, y + 8, 18, 7)
    .fill({ color: '#3d2d24', alpha: 0.55 })
    .poly([x - 18, y + 7, x, y - 12, x + 18, y + 7])
    .fill('#79533b')
    .poly([x - 14, y + 4, x, y - 7, x + 14, y + 4])
    .fill('#a6764e');
  camp.zIndex = y;
  return camp;
}

/**
 * Streams map chunks in and out of the scene around the camera. Ground goes
 * to `groundLayer`; anything that can overlap a character goes to the
 * depth-sorted `depthLayer`.
 */
export function createWorldChunkStreamer({
  map,
  tileStore,
  groundLayer,
  depthLayer
}: {
  map: WorldMap;
  tileStore: TileStore;
  groundLayer: Container;
  depthLayer: Container;
}) {
  // This is a Pixi resource registry, not Svelte state.
  const chunkResources = createChunkResourceRegistry();
  const featuresByChunk = indexByChunk(map.features ?? []);
  const nestsByChunk = indexByChunk(map.goblinNests ?? []);

  const buildChunk = (chunkCol: number, chunkRow: number) => {
    const id = chunkId(chunkCol, chunkRow);
    const ground = new Graphics();
    const overhangRows = new Map<number, Graphics>();
    const depth: Graphics[] = [];
    const addDepth = (graphics: Graphics) => {
      depthLayer.addChild(graphics);
      depth.push(graphics);
      return graphics;
    };
    const rowEnd = Math.min(map.height, (chunkRow + 1) * CHUNK_SIZE);
    const colEnd = Math.min(map.width, (chunkCol + 1) * CHUNK_SIZE);
    for (let row = chunkRow * CHUNK_SIZE; row < rowEnd; row++)
      for (let col = chunkCol * CHUNK_SIZE; col < colEnd; col++) {
        const tile = tileAt(map, { col, row });
        if (!tile) continue;
        drawTileGround(ground, tile, map);
        if (!OVERHANG_KINDS.has(tile.kind)) continue;
        if (tile.kind === 'gate' && fortificationOrientation(tile, map) === 'vertical') {
          // A vertical gate has a passable opening between its two
          // sections, so each section needs its own depth position.
          for (const section of ['upper', 'lower'] as const) {
            const graphics = new Graphics();
            graphics.zIndex = fortificationSectionZIndex(tile.row, section);
            drawTileOverhang(graphics, tile, map, section);
            addDepth(graphics);
          }
        } else {
          let layer = overhangRows.get(tile.row);
          if (!layer) {
            layer = new Graphics();
            layer.zIndex = overhangZIndex(tile.row);
            overhangRows.set(tile.row, layer);
            addDepth(layer);
          }
          drawTileOverhang(layer, tile, map);
        }
      }
    groundLayer.addChild(ground);
    for (const feature of featuresByChunk.get(id) ?? []) addDepth(drawLandmark(feature));
    for (const nest of nestsByChunk.get(id) ?? []) addDepth(drawNestCamp(nest));
    chunkResources.set(id, { ground, depth });
  };
  const buildChunkById = (id: string) => {
    const [x, y] = id.split(',').map(Number);
    buildChunk(x!, y!);
  };

  let lastChunkWindow = '';
  let pendingChunks: string[] = [];
  /** Builds on-screen chunks now, queues the guard ring, and drops chunks that left it. */
  const sync = (camera: { x: number; y: number }, viewport: { width: number; height: number }) => {
    const range = chunkRangeForViewport(map, camera, viewport);
    const windowId = `${range.left},${range.top},${range.right},${range.bottom}`;
    if (windowId !== lastChunkWindow) {
      lastChunkWindow = windowId;
      const visible = chunkRangeForViewport(map, camera, viewport, 0);
      const needed = new Set<string>();
      pendingChunks = [];
      for (let y = range.top; y <= range.bottom; y++)
        for (let x = range.left; x <= range.right; x++) {
          const id = chunkId(x, y);
          needed.add(id);
          if (chunkResources.has(id)) continue;
          const onScreen =
            x >= visible.left && x <= visible.right && y >= visible.top && y <= visible.bottom;
          if (onScreen) buildChunk(x, y);
          else pendingChunks.push(id);
        }
      for (const [id] of chunkResources.values()) if (!needed.has(id)) chunkResources.destroy(id);
      // Pathfinding can touch tiles beyond the rendered views; the store
      // keeps that cache bounded while preferring the rendered window.
      tileStore.retainChunks(needed);
    }
    for (let built = 0; built < PREFETCH_CHUNKS_PER_FRAME && pendingChunks.length;) {
      const id = pendingChunks.shift()!;
      if (chunkResources.has(id)) continue;
      buildChunkById(id);
      built++;
    }
  };
  return { sync, destroy: () => chunkResources.destroyAll() };
}
