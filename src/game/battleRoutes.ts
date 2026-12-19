import type { Point, TileReader } from './types';
import { cardinalNeighbors, samePoint, tileKey } from './worldCoordinates';

export type RouteField = {
  frontier: Point[];
  cursor: number;
  distances: Map<string, number>;
  next: Map<string, Point>;
  done: boolean;
};
export const routeKey = tileKey;
export const createRouteField = (goal: Point): RouteField => ({
  frontier: [{ ...goal }],
  cursor: 0,
  distances: new Map([[routeKey(goal), 0]]),
  next: new Map(),
  done: false
});
/** Expands a reverse cardinal BFS no farther than maxDistance. */
export function advanceRouteField(
  field: RouteField,
  tiles: TileReader,
  budget: number,
  maxDistance = 64
): number {
  let used = 0;
  while (used < budget && field.cursor < field.frontier.length) {
    const current = field.frontier[field.cursor++]!;
    const distance = field.distances.get(routeKey(current))!;
    used++;
    if (distance >= maxDistance) continue;
    for (const next of cardinalNeighbors(current)) {
      const key = routeKey(next);
      if (field.distances.has(key) || !tiles.getTile(next)?.walkable) continue;
      field.distances.set(key, distance + 1);
      field.next.set(key, current);
      field.frontier.push(next);
    }
  }
  if (field.cursor >= field.frontier.length) field.done = true;
  return used;
}

/** Route-field expansion shared by all battles in one simulation step. */
const FIELD_BUDGET_PER_STEP = 512;
/** Default reach: battles farther than this straight-line distance draw no responders. */
const RESPONSE_RADIUS_SQUARED = 64;
/** Longest walk a responder will commit to. */
const MAX_RESPONSE_DISTANCE = 64;

type RoutedBattle = { id: string; tile: Point };
export type BattleResponseRoute<B extends RoutedBattle> = {
  battle: B;
  route: Point[];
  distance: number;
};

/**
 * Owns one incrementally expanded route field per active battle and answers
 * which battle a free actor should walk to, and by which route.
 */
export function createBattleRouteIndex(tiles: TileReader) {
  const fields = new Map<string, RouteField>();
  const fieldFor = (battle: RoutedBattle) => {
    let field = fields.get(battle.id);
    if (!field) {
      field = createRouteField(battle.tile);
      fields.set(battle.id, field);
    }
    return field;
  };
  const advance = (battles: readonly RoutedBattle[]) => {
    if (!battles.length) return;
    let budget = FIELD_BUDGET_PER_STEP;
    for (const battle of [...battles].sort((a, b) => a.id.localeCompare(b.id))) {
      budget -= advanceRouteField(fieldFor(battle), tiles, budget);
      if (!budget) break;
    }
  };
  const traceRoute = (field: RouteField, from: Readonly<Point>, goal: Point) => {
    const route: Point[] = [];
    let cursor: Point = { ...from };
    while (!samePoint(cursor, goal)) {
      const next = field.next.get(routeKey(cursor));
      if (!next) return undefined;
      route.push({ ...next });
      cursor = next;
    }
    return route;
  };
  /**
   * The nearest battle within response range, with its route. Undefined when
   * none qualifies, or while a nearby field is still expanding: a partial
   * field only proves one route exists, and another nearby battle may still
   * reveal a shorter one.
   */
  const nearestResponse = <B extends RoutedBattle>(
    tile: Readonly<Point>,
    battles: readonly B[],
    radiusSquared = RESPONSE_RADIUS_SQUARED
  ): BattleResponseRoute<B> | undefined => {
    const nearby = battles.filter(
      (battle) =>
        (tile.col - battle.tile.col) ** 2 + (tile.row - battle.tile.row) ** 2 <= radiusSquared
    );
    if (nearby.some((battle) => !fieldFor(battle).done)) return undefined;
    let best: { battle: B; field: RouteField; distance: number } | undefined;
    for (const battle of nearby) {
      const field = fieldFor(battle);
      const distance = field.distances.get(routeKey(tile));
      if (distance === undefined || distance > MAX_RESPONSE_DISTANCE) continue;
      if (
        !best ||
        distance < best.distance ||
        (distance === best.distance && battle.id.localeCompare(best.battle.id) < 0)
      )
        best = { battle, field, distance };
    }
    if (!best) return undefined;
    const route = traceRoute(best.field, tile, best.battle.tile);
    return route && { battle: best.battle, route, distance: best.distance };
  };
  return { advance, nearestResponse, forget: (battleId: string) => fields.delete(battleId) };
}
export type BattleRouteIndex = ReturnType<typeof createBattleRouteIndex>;
