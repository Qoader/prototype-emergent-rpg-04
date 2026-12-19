import { tileAt } from './map';
import type {
  Country,
  FortificationOrientation,
  Point,
  RouteConnections,
  Tile,
  TileKind,
  WorldMap
} from './types';

/**
 * Renderer-independent facts about how a tile looks: route joins, wall
 * orientation, banner colours and artwork variation. Both the map renderer
 * and battle scene capture read these, so they hold no Pixi code.
 */

export type FortificationPalette = Pick<Country, 'color' | 'banner'>;
export type OverhangingKind = Extract<
  TileKind,
  'forest' | 'rock' | 'hill' | 'wall' | 'gate' | 'tower'
>;

export const NEUTRAL_PALETTE: FortificationPalette = { color: '#777b82', banner: '#ded7c5' };
export const NO_CONNECTIONS: RouteConnections = {
  north: false,
  east: false,
  south: false,
  west: false
};

/** Tiles drawn as a path surface that joins its route neighbours. */
export const isRouteKind = (kind: TileKind | undefined) =>
  kind === 'road' || kind === 'bridge' || kind === 'gate';

/** Tiles whose artwork reaches into the cell above and needs depth sorting. */
export const isOverhangingTerrain = (kind: TileKind): kind is OverhangingKind =>
  kind === 'forest' ||
  kind === 'rock' ||
  kind === 'hill' ||
  kind === 'wall' ||
  kind === 'gate' ||
  kind === 'tower';

/** Small per-tile number that varies decorative details between neighbours. */
export const tileArtSeed = (point: Readonly<Point>) =>
  Math.abs((point.col * 13 + point.row * 7) % 11);

/** Which cardinal neighbours of `point` are routes, read through `getTile`. */
export function routeConnectionsFrom(
  getTile: (point: Point) => Readonly<Tile> | undefined,
  point: Readonly<Point>
): RouteConnections {
  return {
    north: isRouteKind(getTile({ col: point.col, row: point.row - 1 })?.kind),
    east: isRouteKind(getTile({ col: point.col + 1, row: point.row })?.kind),
    south: isRouteKind(getTile({ col: point.col, row: point.row + 1 })?.kind),
    west: isRouteKind(getTile({ col: point.col - 1, row: point.row })?.kind)
  };
}

export const routeConnections = (map: WorldMap, point: Readonly<Point>) =>
  routeConnectionsFrom((p) => tileAt(map, p), point);

function settlementFor(tile: Tile, map?: WorldMap) {
  return map?.settlements?.find((settlement) => settlement.id === tile.settlementId);
}

export function fortificationOrientation(tile: Tile, map?: WorldMap): FortificationOrientation {
  const settlement = settlementFor(tile, map);
  if (settlement) {
    const { left, top, right, bottom } = settlement.bounds;
    const horizontal = tile.row === top || tile.row === bottom;
    const vertical = tile.col === left || tile.col === right;
    if (horizontal && vertical) {
      if (tile.col === left && tile.row === top) return 'corner-northwest';
      if (tile.col === right && tile.row === top) return 'corner-northeast';
      if (tile.col === left && tile.row === bottom) return 'corner-southwest';
      return 'corner-southeast';
    }
    if (horizontal) return 'horizontal';
    if (vertical) return 'vertical';
  }
  const neighbors = map ? routeConnections(map, tile) : NO_CONNECTIONS;
  if (tile.kind === 'gate') {
    if ((neighbors.north || neighbors.south) && !(neighbors.east || neighbors.west))
      return 'horizontal';
    if ((neighbors.east || neighbors.west) && !(neighbors.north || neighbors.south))
      return 'vertical';
  } else if (map) {
    const northSouth = [
      tileAt(map, { col: tile.col, row: tile.row - 1 }),
      tileAt(map, { col: tile.col, row: tile.row + 1 })
    ].some((candidate) => candidate?.kind === 'wall');
    const eastWest = [
      tileAt(map, { col: tile.col - 1, row: tile.row }),
      tileAt(map, { col: tile.col + 1, row: tile.row })
    ].some((candidate) => candidate?.kind === 'wall');
    if (northSouth && !eastWest) return 'vertical';
  }
  return 'horizontal';
}

/** The banner colours of the country owning a fortification, or a neutral grey. */
export function fortificationPalette(tile: Tile, map?: WorldMap): FortificationPalette {
  const settlement = settlementFor(tile, map);
  const country = map?.countries?.find((candidate) => candidate.id === settlement?.countryId);
  return country ? { color: country.color, banner: country.banner } : NEUTRAL_PALETTE;
}
