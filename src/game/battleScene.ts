import type { Point, TileReader, WorldMap } from './types';
import type { BattleScene } from './battle/types';
import {
  fortificationOrientation,
  fortificationPalette,
  routeConnectionsFrom,
  tileArtSeed
} from './tileAppearance';

/** Freezes the world tile at a contact point as the backdrop of a battle. */
export function captureBattleScene(
  tiles: TileReader,
  map: WorldMap,
  contact: Point
): BattleScene | undefined {
  const source = tiles.getTile(contact);
  if (!source) return undefined;
  return {
    appearance: {
      tile: structuredClone(source),
      seed: tileArtSeed(contact),
      connections: routeConnectionsFrom((point) => tiles.getTile(point), contact),
      fortificationOrientation: fortificationOrientation(source, map),
      palette: fortificationPalette(source, map)
    }
  };
}
