import { CHUNK_SIZE, tileAt } from './map';
import type { Point, Tile, TileReader, WorldMap } from './types';

/** Adapts the legacy world container to the read-only capability used by systems. */
export function createTileReader(map: WorldMap): TileReader {
  return { width: map.width, height: map.height, getTile: (point) => tileAt(map, point) };
}

export type TileStore = TileReader & {
  readonly retainChunks: (chunks: ReadonlySet<string>) => void;
  readonly clear: () => void;
};

/**
 * Procedural chunks kept beyond the retained (visible) set. Off-screen
 * simulation (NPC routing, battle fields) reads terrain far from the camera;
 * evicting everything outside the view made those reads resample terrain on
 * every frame. Least-recently retained/created chunks are evicted first.
 */
export const DEFAULT_CHUNK_CACHE_BUDGET = 1024;

/** Owns procedural cache policy while authored world data remains in WorldMap. */
export function createTileStore(map: WorldMap, budget = DEFAULT_CHUNK_CACHE_BUDGET): TileStore {
  const reader = createTileReader(map);
  return {
    ...reader,
    retainChunks: (chunks) => {
      const cache = map.chunkCache;
      if (!cache) return;
      // Map iteration order is insertion order: re-inserting a retained chunk
      // marks it most recent, so eviction walks from the least recent.
      for (const id of chunks) {
        const chunk = cache.get(id);
        if (!chunk) continue;
        cache.delete(id);
        cache.set(id, chunk);
      }
      for (const id of cache.keys()) {
        if (cache.size <= budget) break;
        if (!chunks.has(id)) cache.delete(id);
      }
    },
    clear: () => map.chunkCache?.clear()
  };
}

export function chunkIdFor(point: Point) {
  return `${Math.floor(point.col / CHUNK_SIZE)},${Math.floor(point.row / CHUNK_SIZE)}`;
}

export type { Tile };
