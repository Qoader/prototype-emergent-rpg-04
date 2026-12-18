import { advanceMovement, createMovement, type Facing, type Movement } from './movement';
import { findPath, type SearchBounds } from './pathfinding';
import { isRoadSurface } from './domainTiles';
import type { GoblinNest, Point, Settlement, TileReader } from './types';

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
const key = (p: Point) => `${p.col},${p.row}`;
const distanceSquared = (a: Point, b: Point) => (a.col - b.col) ** 2 + (a.row - b.row) ** 2;
const randomFor = (seed: number, id: string) => {
  let value = (seed ^ 2166136261) >>> 0;
  for (const char of id) value = Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0;
  return () => {
    value = Math.imul(value ^ (value >>> 15), 2246822519) >>> 0;
    value = Math.imul(value ^ (value >>> 13), 3266489917) >>> 0;
    return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
  };
};

export function createGoblinSimulation(options: {
  seed?: number;
  nests: readonly GoblinNest[];
  tiles: TileReader;
  settlements?: readonly Settlement[];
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
    battle: {
      battleId?: string;
      destination: Point;
      arrived: boolean;
      approachEdge: 'north' | 'east' | 'south' | 'west';
    } | null;
    battleRetry: number;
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
  const cellKey = (p: Point) => p.row * 65536 + p.col;
  const isInSettlement = (p: Point) =>
    settlements.some(
      (s) =>
        p.col >= s.bounds.left &&
        p.col <= s.bounds.right &&
        p.row >= s.bounds.top &&
        p.row <= s.bounds.bottom
    );
  const ROAD_CLEARANCE = 3;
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
          data.set(cellKey(point), tile);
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
      const phaseRandom = randomFor(options.seed ?? 0, `decision:${id}`);
      states.push({
        id,
        nest,
        home: { ...spawn },
        movement: createMovement(spawn),
        random: randomFor(options.seed ?? 0, id),
        phase: 'roaming',
        targetId: null,
        lastSeen: null,
        unseen: 0,
        decision: index === 0 ? 0 : phaseRandom() * DECISION_INTERVAL,
        pause: 0,
        trail: [spawn],
        trailIndex: new Map([[key(spawn), 0]]),
        destination: null,
        battle: null,
        battleRetry: 0
      });
    }
  const chooseTarget = (state: State, targets: readonly GoblinTarget[]) =>
    targets
      .filter(
        (target) => distanceSquared(state.movement.tile, target.tile) <= DETECTION_RADIUS ** 2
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
            getTile: (point) => (point.col < 0 ? undefined : roamingData.get(cellKey(point)))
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
      current && distanceSquared(state.movement.tile, current.tile) <= DETECTION_RADIUS ** 2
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
    state.battleRetry = Math.max(0, state.battleRetry - dt);
    if (state.battle) {
      if (!state.battle.arrived) {
        const before = { ...state.movement.tile };
        advanceMovement(state.movement, dt, 5);
        if (!state.movement.route.length) {
          state.battle.arrived = true;
          const dx = state.movement.tile.col - before.col,
            dy = state.movement.tile.row - before.row;
          state.battle.approachEdge =
            Math.abs(dx) >= Math.abs(dy)
              ? dx >= 0
                ? 'west'
                : 'east'
              : dy >= 0
                ? 'north'
                : 'south';
        }
      }
      return;
    }
    const before = state.movement.tile;
    advanceMovement(state.movement, dt, state.phase === 'pursuing' ? PURSUIT_SPEED : ROAM_SPEED);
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
  const tick = (deltaSeconds: number, targets: readonly GoblinTarget[] = []) => {
    accumulator += Math.min(Math.max(0, deltaSeconds), 0.1);
    while (accumulator >= 1 / 60) {
      for (const state of states) stepState(state, 1 / 60, targets);
      accumulator -= 1 / 60;
    }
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
  const remove = (id: string) => {
    const index = states.findIndex((state) => state.id === id);
    if (index < 0) return false;
    states.splice(index, 1);
    return true;
  };
  const removeAll = () => {
    states.splice(0, states.length);
  };
  const step = (delta: number, targets: readonly GoblinTarget[] = []) => {
    for (const state of states) stepState(state, delta, targets);
  };
  /** Allocation-free read of live actor state; callers must not retain or mutate the values. */
  const forEachActor = (
    visit: (
      id: string,
      tile: Readonly<Point>,
      position: Readonly<{ x: number; y: number }>,
      facing: Facing,
      walking: boolean
    ) => void
  ) => {
    for (const state of states)
      visit(
        state.id,
        state.movement.tile,
        state.movement.position,
        state.movement.facing,
        state.movement.route.length > 0
      );
  };
  const respondToBattle = (destination: Point, detect: Point) => {
    for (const state of states) {
      if (
        state.battle ||
        state.battleRetry > 0 ||
        distanceSquared(state.movement.tile, detect) > DETECTION_RADIUS ** 2
      )
        continue;
      const route = findPath(tiles, state.movement.tile, destination, undefined, {
        cardinalOnly: true
      });
      state.battleRetry = DECISION_INTERVAL;
      if (route) {
        setRoute(state, route, destination);
        state.battle = {
          destination: { ...destination },
          arrived: route.length === 0,
          approachEdge: 'east'
        };
      }
    }
  };
  const battleResponses = () =>
    states
      .filter((s) => s.battle)
      .map((s) => ({
        id: s.id,
        battleId: s.battle!.battleId,
        arrived: s.battle!.arrived,
        approachEdge: s.battle!.approachEdge
      }));
  const respondToBattleFor = (
    id: string,
    battleId: string,
    destination: Point,
    suppliedRoute?: Point[]
  ) => {
    const state = states.find((value) => value.id === id);
    if (!state || state.battle) return false;
    const route =
      suppliedRoute ??
      findPath(tiles, state.movement.tile, destination, undefined, { cardinalOnly: true });
    if (!route || route.length > 64) return false;
    setRoute(state, route, destination);
    state.battle = {
      battleId,
      destination: { ...destination },
      arrived: route.length === 0,
      approachEdge: 'east'
    };
    return true;
  };
  const setParticipant = (id: string, value: boolean) => {
    const state = states.find((s) => s.id === id);
    if (!state?.battle) return;
    if (!value) state.battle = null;
    else state.battle.arrived = true;
  };
  /** Freeze one registry participant without committing unrelated goblins. */
  const holdForBattle = (id: string) => {
    const state = states.find((s) => s.id === id);
    if (!state) return false;
    setRoute(state, [], null);
    state.battle = { destination: { ...state.movement.tile }, arrived: true, approachEdge: 'east' };
    return true;
  };
  const releaseBattle = (id: string) => {
    const state = states.find((s) => s.id === id);
    if (!state?.battle) return false;
    state.battle = null;
    return true;
  };
  const clearBattleResponses = () => {
    for (const state of states)
      if (state.battle) {
        if (state.battle.arrived) startReturn(state);
        state.battle = null;
      }
  };
  return {
    tick,
    step,
    snapshots,
    forEachActor,
    remove,
    removeAll,
    respondToBattle,
    respondToBattleFor,
    battleResponses,
    setParticipant,
    holdForBattle,
    releaseBattle,
    clearBattleResponses
  };
}
