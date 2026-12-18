import type { Point, Tile, WorldMap } from './types';
import { CHUNK_SIZE, TILE_SIZE } from './worldConstants';
import { tileKey } from './worldCoordinates';
import { createTerrainSampler, type TerrainSampler } from './terrain';
// Building a sampler per cache miss is wasteful: memoize it per map, and
// rebuild it only if the inputs it closes over change.
const samplers = new WeakMap<
  WorldMap,
  {
    seed: number;
    width: number;
    height: number;
    countries: WorldMap['countries'];
    sampler: TerrainSampler;
  }
>();
function samplerFor(map: WorldMap): TerrainSampler {
  const seed = map.seed ?? 7331,
    existing = samplers.get(map);
  if (
    existing &&
    existing.seed === seed &&
    existing.width === map.width &&
    existing.height === map.height &&
    existing.countries === map.countries
  )
    return existing.sampler;
  const sampler = createTerrainSampler({
    seed,
    width: map.width,
    height: map.height,
    countries: map.countries!
  });
  samplers.set(map, {
    seed,
    width: map.width,
    height: map.height,
    countries: map.countries,
    sampler
  });
  return sampler;
}
export function tileAt(map: WorldMap, point: Point): Tile | undefined {
  if (point.col < 0 || point.row < 0 || point.col >= map.width || point.row >= map.height) return;
  const chunk = `${Math.floor(point.col / CHUNK_SIZE)},${Math.floor(point.row / CHUNK_SIZE)}`,
    id = tileKey(point),
    cached = map.chunkCache?.get(chunk)?.get(id);
  if (cached) return cached;
  const legacy = map.tiles?.[point.row * map.width + point.col];
  if (legacy) return legacy;
  const overlay = map.overlays?.get(id);
  if (overlay) return overlay;
  if (!map.countries?.length) return;
  const tile = samplerFor(map).baseTile(point);
  let c = map.chunkCache?.get(chunk);
  if (!c) {
    c = new Map();
    map.chunkCache?.set(chunk, c);
  }
  c.set(id, tile);
  return tile;
}
export function evictChunkCache(map: WorldMap, neededChunks: ReadonlySet<string>) {
  for (const id of map.chunkCache?.keys() ?? [])
    if (!neededChunks.has(id)) map.chunkCache?.delete(id);
}
export function chunkRangeForViewport(
  map: Pick<WorldMap, 'width' | 'height'>,
  camera: { x: number; y: number },
  viewport: { width: number; height: number },
  guard = 1
) {
  const pixels = CHUNK_SIZE * TILE_SIZE,
    maxCol = Math.ceil(map.width / CHUNK_SIZE) - 1,
    maxRow = Math.ceil(map.height / CHUNK_SIZE) - 1;
  return {
    left: Math.max(0, Math.floor(Math.max(0, -camera.x) / pixels) - guard),
    top: Math.max(0, Math.floor(Math.max(0, -camera.y) / pixels) - guard),
    right: Math.min(
      maxCol,
      Math.floor(Math.max(0, -camera.x + viewport.width - 1) / pixels) + guard
    ),
    bottom: Math.min(
      maxRow,
      Math.floor(Math.max(0, -camera.y + viewport.height - 1) / pixels) + guard
    )
  };
}
export const clampPoint = (map: Pick<WorldMap, 'width' | 'height'>, point: Point): Point => ({
  col: Math.max(0, Math.min(map.width - 1, point.col)),
  row: Math.max(0, Math.min(map.height - 1, point.row))
});
