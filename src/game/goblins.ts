import { advanceMovement, createMovement, type Facing, type Movement } from './movement';
import { findPath, type SearchBounds } from './pathfinding';
import { isRoadSurface } from './domainTiles';
import {
  advanceTowardBattle,
  createBattleCommitments,
  type BattleCommitment
} from './npcBattleCommitment';
import { createNpcRoster } from './npcRoster';
import { seededRandom } from './seededRandom';
import type { GoblinNest, Point, Settlement, TileReader } from './types';
import { containsPoint, distanceSquared, packedTileKey, tileKey as key } from './worldCoordinates';

export type GoblinTarget = {
  id: string;
  kind: 'player' | 'adventurer';
  tile: Point;
  position?: { x: number; y: number };
};
export type GoblinPhase = 'roaming' | 'pursuing' | 'returning';
export type GoblinSnapshot = {
  id: string;
  nestId: string;
  position: { x: number; y: number };
  tile: Point;
  facing: Facing;
  walking: boolean;
  phase: GoblinPhase;
  targetId: string | null;
};
export type GoblinSimulation = ReturnType<typeof createGoblinSimulation>;
const ROAM_RADIUS = 16;
const DETECTION_RADIUS = 8;
const ROAM_SPEED = 3;
const PURSUIT_SPEED = 6;
const MEMORY_SECONDS = 3;
const DECISION_INTERVAL = 0.2;
const ROAD_CLEARANCE = 3;
const STEP_SECONDS = 1 / 60;

export function createGoblinSimulation(options: {
  seed?: number;
  nests: readonly GoblinNest[];
  tiles: TileReader;
  settlements?: readonly Settlement[];
  /** Multiplier on a goblin's walking speed (agility, load, fatigue). */
  speedFactor?: (id: string) => number;
  /** How far (in tiles) a goblin spots prey; DETECTION_RADIUS when omitted. */
  detectionRadius?: (id: string) => number;
}) {
  const { tiles, settlements = [] } = options;
  type State = {
    id: string;
    nest: GoblinNest;
    home: Point;
    movement: Movement;
    random: () => number;
    phase: GoblinPhase;
    targetId: string | null;
    lastSeen: Point | null;
    unseen: number;
    decision: number;
    pause: number;
    trail: Point[];
    trailIndex: Map<string, number>;
    destination: Point | null;
    battle: BattleCommitment | null;
  };
  const states: State[] = [];
  const roamingTiles = new Map<string, Point[]>();
  // The roaming set is static for the lifetime of a world. Keep a keyed
  // reader beside it so a roaming A* search never falls back to procedural
  // terrain reads for every neighbor expansion.
  const roamingTileData = new Map<
    string,
    Map<number, Readonly<ReturnType<TileReader['getTile']>>>
  >();
  const isInSettlement = (p: Point) => settlements.some((s) => containsPoint(s.bounds, p));
  const getRoamingTiles = (nest: GoblinNest) => {
    const existing = roamingTiles.get(nest.id);
    if (existing) return existing;
    const result: Point[] = [];
    const data = new Map<number, Readonly<NonNullable<ReturnType<TileReader['getTile']>>>>();
    // Read the roaming box plus the road-clearance margin exactly once; the
    // clearance test then reuses these reads instead of 49 lookups per tile.
    const reach = ROAM_RADIUS + ROAD_CLEARANCE,
      side = reach * 2 + 1;
    const box = new Array<ReturnType<TileReader['getTile']>>(side * side);
    for (let dy = -reach; dy <= reach; dy += 1)
      for (let dx = -reach; dx <= reach; dx += 1)
        box[(dy + reach) * side + dx + reach] = tiles.getTile({
          col: nest.col + dx,
          row: nest.row + dy
        });
    const at = (col: number, row: number) =>
      box[(row - nest.row + reach) * side + col - nest.col + reach];
    const awayFromRoad = (col: number, row: number) => {
      for (let y = row - ROAD_CLEARANCE; y <= row + ROAD_CLEARANCE; y += 1)
        for (let x = col - ROAD_CLEARANCE; x <= col + ROAD_CLEARANCE; x += 1)
          if (
            (x - col) ** 2 + (y - row) ** 2 <= ROAD_CLEARANCE ** 2 &&
            isRoadSurface(at(x, y)?.kind)
          )
            return false;
      return true;
    };
    for (
      let row = Math.max(0, nest.row - ROAM_RADIUS);
      row <= Math.min(tiles.height - 1, nest.row + ROAM_RADIUS);
      row += 1
    )
      for (
        let col = Math.max(0, nest.col - ROAM_RADIUS);
        col <= Math.min(tiles.width - 1, nest.col + ROAM_RADIUS);
        col += 1
      ) {
        const point = { col, row };
        const tile = at(col, row);
        if (
          tile?.walkable &&
          distanceSquared(nest, point) <= ROAM_RADIUS ** 2 &&
          !isInSettlement(point) &&
          awayFromRoad(col, row)
        ) {
          result.push(point);
          data.set(packedTileKey(point), tile);
        }
      }
    roamingTiles.set(nest.id, result);
    roamingTileData.set(nest.id, data);
    return result;
  };
  for (const nest of options.nests)
    for (let index = 0; index < nest.spawnTiles.length; index += 1) {
      const id = `goblin-${nest.id}-${index}`;
      const spawn = nest.spawnTiles[index]!;
      const phaseRandom = seededRandom(options.seed ?? 0, `decision:${id}`);
      states.push({
        id,
        nest,
        home: { ...spawn },
        movement: createMovement(spawn),
        random: seededRandom(options.seed ?? 0, id),
        phase: 'roaming',
        targetId: null,
        lastSeen: null,
        unseen: 0,
        decision: index === 0 ? 0 : phaseRandom() * DECISION_INTERVAL,
        pause: 0,
        trail: [spawn],
        trailIndex: new Map([[key(spawn), 0]]),
        destination: null,
        battle: null
      });
    }
  const detectionSquared = (state: State) =>
    (options.detectionRadius?.(state.id) ?? DETECTION_RADIUS) ** 2;
  const chooseTarget = (state: State, targets: readonly GoblinTarget[]) =>
    targets
      .filter(
        (target) => distanceSquared(state.movement.tile, target.tile) <= detectionSquared(state)
      )
      .sort(
        (a, b) =>
          distanceSquared(state.movement.tile, a.tile) -
            distanceSquared(state.movement.tile, b.tile) || a.id.localeCompare(b.id)
      )[0];
  const setRoute = (state: State, route: Point[], destination: Point | null) => {
    state.movement.route = route;
    state.destination = destination;
    state.movement.destination = destination;
  };
  /** Keep the breadcrumb list and its reverse lookup in lockstep. */
  const truncateTrail = (state: State, length: number) => {
    for (let index = length; index < state.trail.length; index += 1)
      state.trailIndex.delete(key(state.trail[index]!));
    state.trail.length = length;
  };
  const pursuitBounds = (a: Point, b: Point): SearchBounds => ({
    minCol: Math.max(0, Math.min(a.col, b.col) - ROAM_RADIUS),
    maxCol: Math.min(tiles.width - 1, Math.max(a.col, b.col) + ROAM_RADIUS),
    minRow: Math.max(0, Math.min(a.row, b.row) - ROAM_RADIUS),
    maxRow: Math.min(tiles.height - 1, Math.max(a.row, b.row) + ROAM_RADIUS)
  });
  const routeTo = (state: State, destination: Point, bounded = false, roaming = false) => {
    if (roaming) getRoamingTiles(state.nest);
    const roamingData = roaming ? roamingTileData.get(state.nest.id) : undefined;
    return findPath(
      roamingData
        ? {
            width: tiles.width,
            height: tiles.height,
            getTile: (point) => (point.col < 0 ? undefined : roamingData.get(packedTileKey(point)))
          }
        : tiles,
      state.movement.tile,
      destination,
      bounded ? pursuitBounds(state.movement.tile, destination) : undefined,
      state.battle ? { cardinalOnly: true } : undefined
    );
  };
  const startReturn = (state: State) => {
    state.phase = 'returning';
    state.targetId = null;
    state.lastSeen = null;
    const currentIndex = state.trail.findIndex((point) => key(point) === key(state.movement.tile));
    const trailRoute = currentIndex >= 0 ? state.trail.slice(0, currentIndex).reverse() : [];
    if (currentIndex >= 0) {
      truncateTrail(state, currentIndex + 1);
    }
    // Breadcrumbs are cheap and already describe the route back through
    // explored terrain. If they are stale or incomplete, keep the fallback
    // search bounded to the current/home neighborhood.
    const route =
      trailRoute.length && trailRoute.every((point) => tiles.getTile(point)?.walkable)
        ? trailRoute
        : routeTo(state, state.home, true);
    setRoute(state, route ?? [], state.home);
  };
  const decide = (state: State, targets: readonly GoblinTarget[]) => {
    const current = state.targetId
      ? targets.find((target) => target.id === state.targetId)
      : undefined;
    const visible =
      current && distanceSquared(state.movement.tile, current.tile) <= detectionSquared(state)
        ? current
        : state.phase === 'pursuing'
          ? undefined
          : chooseTarget(state, targets);
    if (visible) {
      const targetChanged =
        state.phase !== 'pursuing' ||
        state.targetId !== visible.id ||
        !state.lastSeen ||
        key(state.lastSeen) !== key(visible.tile);
      state.phase = 'pursuing';
      state.targetId = visible.id;
      state.lastSeen = { ...visible.tile };
      state.unseen = 0;
      // Perception is frequent, but route planning only happens when the
      // target changes or the previous route has been consumed.
      if (
        targetChanged &&
        (!state.movement.route.length ||
          !state.destination ||
          key(state.destination) !== key(visible.tile))
      ) {
        const route = routeTo(state, visible.tile, true);
        if (route) setRoute(state, route, visible.tile);
      }
      return;
    }
    if (state.phase === 'pursuing') {
      state.unseen += DECISION_INTERVAL;
      if (state.unseen >= MEMORY_SECONDS) {
        startReturn(state);
        return;
      }
      if (state.lastSeen && !state.movement.route.length) {
        const route = routeTo(state, state.lastSeen, true);
        if (route) setRoute(state, route, state.lastSeen);
      }
      return;
    }
    if (state.phase === 'returning') {
      if (!state.movement.route.length && key(state.movement.tile) === key(state.home)) {
        state.phase = 'roaming';
        state.pause = 1;
      }
      return;
    }
    if (state.pause > 0) return;
    const candidates = getRoamingTiles(state.nest);
    if (state.movement.route.length) return;
    const here = state.movement.tile;
    const isHere = (point: Point) => point.col === here.col && point.row === here.row;
    const candidateCount = candidates.length - (candidates.some(isHere) ? 1 : 0);
    if (candidateCount <= 0) {
      state.pause = 1;
      return;
    }
    let selection = Math.floor(state.random() * candidateCount);
    let destination: Point | undefined;
    for (const point of candidates) {
      if (isHere(point)) continue;
      if (selection-- === 0) {
        destination = point;
        break;
      }
    }
    if (!destination) {
      state.pause = 1;
      return;
    }
    const route = routeTo(state, destination, false, true);
    if (route) setRoute(state, route, destination);
    else state.pause = 1;
  };
  const stepState = (state: State, dt: number, targets: readonly GoblinTarget[]) => {
    if (state.battle) {
      advanceTowardBattle(state, dt, options.speedFactor?.(state.id) ?? 1);
      return;
    }
    const before = state.movement.tile;
    advanceMovement(
      state.movement,
      dt,
      (state.phase === 'pursuing' ? PURSUIT_SPEED : ROAM_SPEED) *
        (options.speedFactor?.(state.id) ?? 1)
    );
    if (key(before) !== key(state.movement.tile)) {
      const tileKey = key(state.movement.tile);
      const prior = state.trailIndex.get(tileKey);
      if (prior !== undefined) {
        truncateTrail(state, prior + 1);
      } else {
        state.trailIndex.set(tileKey, state.trail.length);
        state.trail.push({ ...state.movement.tile });
      }
    }
    if (state.pause > 0) state.pause = Math.max(0, state.pause - dt);
    state.decision -= dt;
    if (state.decision <= 0) {
      state.decision += DECISION_INTERVAL;
      decide(state, targets);
    }
    if (state.phase === 'roaming' && !state.movement.route.length && state.destination) {
      state.destination = null;
      state.pause = 1 + state.random() * 2;
    }
  };
  let accumulator = 0;
  /** Fixed-step driver for callers without their own clock; frames are capped at 0.1 s. */
  const tick = (deltaSeconds: number, targets: readonly GoblinTarget[] = []) => {
    accumulator += Math.min(Math.max(0, deltaSeconds), 0.1);
    while (accumulator >= STEP_SECONDS) {
      for (const state of states) stepState(state, STEP_SECONDS, targets);
      accumulator -= STEP_SECONDS;
    }
  };
  const step = (delta: number, targets: readonly GoblinTarget[] = []) => {
    for (const state of states) stepState(state, delta, targets);
  };
  const snapshots = () =>
    states.map((state): GoblinSnapshot => ({
      id: state.id,
      nestId: state.nest.id,
      position: { ...state.movement.position },
      tile: { ...state.movement.tile },
      facing: state.movement.facing,
      walking: state.movement.route.length > 0,
      phase: state.phase,
      targetId: state.targetId
    }));
  return {
    tick,
    step,
    snapshots,
    ...createNpcRoster(states),
    ...createBattleCommitments(states, {
      defaultEdge: 'east',
      setRoute,
      returnHome: startReturn
    })
  };
}
