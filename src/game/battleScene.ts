import type { Point, TileReader, WorldMap } from './types';
import type { BattleScene } from './battle/types';
import { fortificationOrientation, fortificationPalette } from './tileIllustration';
import { cardinalNeighbors } from './worldCoordinates';

const ROUTE_KINDS = new Set(['road', 'bridge', 'gate']);

/** Freezes the world tile at a contact point as the backdrop of a battle. */
export function captureBattleScene(
  tiles: TileReader,
  map: WorldMap,
  contact: Point
): BattleScene | undefined {
  const source = tiles.getTile(contact);
  if (!source) return undefined;
  const [north, east, south, west] = cardinalNeighbors(contact).map((point) =>
    ROUTE_KINDS.has(tiles.getTile(point)?.kind ?? '')
  );
  return {
    appearance: {
      tile: structuredClone(source),
      seed: Math.abs((contact.col * 13 + contact.row * 7) % 11),
      connections: { north: north!, east: east!, south: south!, west: west! },
      fortificationOrientation: fortificationOrientation(source, map),
      palette: fortificationPalette(source, map)
    }
  };
}
