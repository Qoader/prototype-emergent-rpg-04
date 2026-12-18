import type { Point } from './types';
import { packedTileKey, samePoint } from './worldCoordinates';

/** Anything that can enumerate actor ids and their current tiles. */
export type ActorSource = {
  forEachActor: (visit: (id: string, tile: Readonly<Point>) => void) => void;
};
export type TileContact = { tile: Point; adventurers: string[]; goblins: string[] };

/** The free goblin standing on `tile` that sorts first by id, if any. */
export function findGoblinContact(
  tile: Readonly<Point>,
  goblins: ActorSource,
  isCommitted: (id: string) => boolean
): string | undefined {
  let selected: string | undefined;
  goblins.forEachActor((id, goblinTile) => {
    if (!samePoint(goblinTile, tile) || isCommitted(id)) return;
    if (selected === undefined || id.localeCompare(selected) < 0) selected = id;
  });
  return selected;
}

/**
 * Tiles where free adventurers and free goblins meet, in row-major order.
 * Each contact lists its ids sorted, so the first of each side leads the battle.
 */
export function findTileContacts(
  adventurers: ActorSource,
  goblins: ActorSource,
  isCommitted: (id: string) => boolean
): TileContact[] {
  // A contact needs both kinds on one tile: bucket the few adventurers, then
  // only add goblins that share one of their tiles.
  const buckets = new Map<number, TileContact>();
  adventurers.forEachActor((id, tile) => {
    if (isCommitted(id)) return;
    const bucket = buckets.get(packedTileKey(tile));
    if (bucket) bucket.adventurers.push(id);
    else buckets.set(packedTileKey(tile), { tile: { ...tile }, adventurers: [id], goblins: [] });
  });
  if (buckets.size)
    goblins.forEachActor((id, tile) => {
      const bucket = buckets.get(packedTileKey(tile));
      if (bucket && !isCommitted(id)) bucket.goblins.push(id);
    });
  return [...buckets.values()]
    .filter((contact) => contact.goblins.length)
    .sort((a, b) => a.tile.row - b.tile.row || a.tile.col - b.tile.col)
    .map((contact) => ({
      ...contact,
      adventurers: contact.adventurers.sort(),
      goblins: contact.goblins.sort()
    }));
}
