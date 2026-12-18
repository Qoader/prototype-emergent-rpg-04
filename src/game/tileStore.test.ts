import { describe, expect, it } from 'vitest';
import { createMap } from './map';
import { createTileStore } from './tileStore';

describe('tile store', () => {
  it('exposes stable reads and releases procedural chunks', () => {
    const map = createMap(424242);
    const store = createTileStore(map);
    const point = { col: 1000, row: 1000 };
    const first = store.getTile(point);
    expect(store.getTile(point)).toBe(first);
    store.retainChunks(new Set());
    expect(store.getTile(point)).toEqual(first);
    store.clear();
    expect(store.getTile(point)).toEqual(first);
  });
  it('keeps recently used procedural chunks up to its budget', () => {
    const map = createMap(424242);
    const store = createTileStore(map, 2);
    for (const col of [1000, 1016, 1032]) store.getTile({ col, row: 1000 });
    expect(map.chunkCache?.size).toBe(3);
    // The oldest chunk is evicted first, unless it is retained.
    store.retainChunks(new Set(['62,62']));
    expect([...(map.chunkCache?.keys() ?? [])].sort()).toEqual(['62,62', '64,62']);
    store.retainChunks(new Set());
    expect(map.chunkCache?.size).toBe(2);
  });
});
