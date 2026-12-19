import { advanceMovement, createMovement, type Facing } from './movement';
import { isTraversableRoute } from './domainTiles';
import {
  advanceTowardBattle,
  createBattleCommitments,
  type BattleCommitment
} from './npcBattleCommitment';
import { createNpcRoster } from './npcRoster';
import { seededRandom } from './seededRandom';
import type { Point, Settlement, TileReader, WorldMap } from './types';
import { cardinalNeighbors, containsPoint, samePoint, tileKey as key } from './worldCoordinates';

export type AdventurerPhase = 'roaming' | 'returning' | 'traveling';
export type AdventurerSnapshot = {
  id: string;
  position: { x: number; y: number };
  tile: Point;
  facing: Facing;
  walking: boolean;
  phase: AdventurerPhase;
  currentSettlementId: string | null;
  previousSettlementId: string | null;
  destinationSettlementId: string | null;
};

const SPEED = 3;
const STEP_SECONDS = 1 / 60;
const randomRange = (r: () => number, min: number, max: number) => min + r() * (max - min);

function path(
  reader: TileReader,
  start: Point,
  goal: Point,
  allowed: (p: Point) => boolean,
  bounds?: Settlement['bounds']
): Point[] | null {
  if (!allowed(start) || !allowed(goal)) return null;
  // Numeric keys and push+reverse: this BFS can span the road network.
  const id = (p: Point) => (p.row + 1) * 65536 + p.col + 1;
  const startId = id(start),
    goalId = id(goal);
  const queue = [start];
  const came = new Map<number, Point>();
  const seen = new Set([startId]);
  const inside = (p: Point) => !bounds || containsPoint(bounds, p);
  for (let i = 0; i < queue.length; i += 1) {
    const current = queue[i]!;
    if (id(current) === goalId) {
      const route: Point[] = [];
      let c = current;
      while (id(c) !== startId) {
        route.push(c);
        c = came.get(id(c))!;
      }
      return route.reverse();
    }
    for (const n of cardinalNeighbors(current)) {
      const nId = id(n);
      if (!inside(n) || !reader.getTile(n)?.walkable || !allowed(n) || seen.has(nId)) continue;
      seen.add(nId);
      came.set(nId, current);
      queue.push(n);
    }
  }
  return null;
}

export function createAdventurerSimulation(
  map: WorldMap,
  reader: TileReader,
  options: {
    /** Multiplier on an adventurer's walking speed (agility, load, fatigue). */
    speedFactor?: (id: string) => number;
  } = {}
) {
  const speedOf = (id: string) => SPEED * (options.speedFactor?.(id) ?? 1);
  const settlements = [...(map.settlements ?? [])];
  const byId = new Map(settlements.map((s) => [s.id, s]));
  const adjacency = new Map<string, string[]>();
  for (const s of settlements) adjacency.set(s.id, []);
  for (const road of map.roads ?? []) {
    const [a, b] = road.settlementIds;
    if (byId.has(a) && byId.has(b)) {
      adjacency.get(a)!.push(b);
      adjacency.get(b)!.push(a);
    }
  }
  for (const values of adjacency.values()) values.sort();
  const states = settlements.map((settlement) => {
    const id = `adventurer-${settlement.id}`;
    const movement = createMovement({ col: settlement.col, row: settlement.row });
    const random = seededRandom(map.seed ?? 0, id);
    return {
      id,
      settlement,
      movement,
      random,
      phase: 'roaming' as AdventurerPhase,
      current: settlement.id as string | null,
      previous: null as string | null,
      destination: null as string | null,
      visit: randomRange(random, 0, 60),
      pause: 0,
      target: null as Point | null,
      finishingRoamStep: false,
      battle: null as BattleCommitment | null
    };
  });
  type State = (typeof states)[number];
  const walkable = (p: Point) => reader.getTile(p)?.walkable === true;
  /** Routes an adventurer to its settlement's centre, staying inside its walls when `bounded`. */
  const routeHome = (state: State, bounded = true) => {
    const home = { col: state.settlement.col, row: state.settlement.row };
    state.movement.route =
      path(
        reader,
        state.movement.tile,
        home,
        walkable,
        bounded ? state.settlement.bounds : undefined
      ) ?? [];
    state.movement.destination = home;
  };
  const localTargets = new Map<string, Point[]>();
  const local = (s: Settlement) => {
    let result = localTargets.get(s.id);
    if (result) return result;
    result = [];
    const start = { col: s.col, row: s.row };
    if (!reader.getTile(start)?.walkable) return result;
    const queue = [start],
      seen = new Set([key(start)]);
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index]!;
      result.push(current);
      for (const next of cardinalNeighbors(current)) {
        if (!containsPoint(s.bounds, next) || seen.has(key(next)) || !walkable(next)) continue;
        seen.add(key(next));
        queue.push(next);
      }
    }
    localTargets.set(s.id, result);
    return result;
  };
  const roadAllowed = (p: Point) => {
    const t = reader.getTile(p);
    if (!t?.walkable) return false;
    if (isTraversableRoute(t.kind)) return true;
    return settlements.some((s) => containsPoint(s.bounds, p));
  };
  // Road routes are static for a world: cache them by exact start tile and
  // destination, and hand out copies because movement consumes its route.
  const travelRoutes = new Map<string, Point[] | null>();
  const travelRoute = (start: Point, target: Settlement) => {
    const id = `${start.col},${start.row}>${target.id}`;
    let route = travelRoutes.get(id);
    if (route === undefined) {
      route = path(reader, start, { col: target.col, row: target.row }, roadAllowed);
      travelRoutes.set(id, route);
    }
    return route && [...route];
  };
  const chooseTravel = (state: State) => {
    const candidates = [
      ...new Set((adjacency.get(state.settlement.id) ?? []).filter((id) => byId.has(id)))
    ];
    const alternatives = candidates.filter((id) => id !== state.previous);
    const options = alternatives.length ? alternatives : candidates;
    if (!options.length) return false;
    const pending = [...options];
    while (pending.length) {
      const destination = pending.splice(Math.floor(state.random() * pending.length), 1)[0]!;
      const target = byId.get(destination)!;
      const route = travelRoute(state.movement.tile, target);
      if (route) {
        state.destination = destination;
        state.previous = state.settlement.id;
        state.current = null;
        state.phase = 'traveling';
        state.movement.route = route;
        state.movement.destination = { col: target.col, row: target.row };
        return true;
      }
    }
    return false;
  };
  const tickOne = (state: State, dt: number) => {
    if (state.battle) {
      advanceTowardBattle(state, dt, options.speedFactor?.(state.id) ?? 1);
      return;
    }
    const before = state.movement.route.length;
    if (state.phase === 'traveling') {
      advanceMovement(state.movement, dt, speedOf(state.id));
      if (!state.movement.route.length && state.destination) {
        state.settlement = byId.get(state.destination)!;
        state.current = state.destination;
        state.destination = null;
        state.phase = 'roaming';
        state.visit = randomRange(state.random, 40, 60);
        state.pause = 0;
        state.target = null;
      }
      return;
    }
    state.visit -= dt;
    if (state.phase === 'roaming' && state.visit <= 0) {
      state.phase = 'returning';
      state.target = null;
      state.finishingRoamStep = state.movement.route.length > 0;
      if (!state.finishingRoamStep) routeHome(state);
    }
    if (state.phase === 'returning') {
      advanceMovement(state.movement, dt, speedOf(state.id));
      if (state.finishingRoamStep && !state.movement.route.length) {
        state.finishingRoamStep = false;
        routeHome(state);
        return;
      }
      if (!state.movement.route.length) {
        state.visit = randomRange(state.random, 40, 60);
        state.phase = 'roaming';
        chooseTravel(state);
      }
      return;
    }
    if (state.pause > 0) {
      state.pause = Math.max(0, state.pause - dt);
      return;
    }
    if (!state.movement.route.length) {
      const here = state.movement.tile;
      const candidates = local(state.settlement).filter((p) => !samePoint(p, here));
      state.target = candidates.length
        ? candidates[Math.floor(state.random() * candidates.length)]!
        : null;
      if (state.target)
        state.movement.route =
          path(reader, state.movement.tile, state.target, walkable, state.settlement.bounds) ?? [];
      state.movement.destination = state.target;
      if (!state.movement.route.length) state.pause = randomRange(state.random, 1, 3);
    }
    advanceMovement(state.movement, dt, speedOf(state.id));
    if (before > 0 && !state.movement.route.length) state.pause = randomRange(state.random, 1, 3);
  };
  let accumulator = 0;
  /** Fixed-step driver for callers without their own clock; frames are capped at 0.1 s. */
  const tick = (delta: number) => {
    accumulator += Math.min(Math.max(0, delta), 0.1);
    while (accumulator >= STEP_SECONDS) {
      for (const state of states) tickOne(state, STEP_SECONDS);
      accumulator -= STEP_SECONDS;
    }
  };
  const step = (delta: number) => {
    for (const state of states) tickOne(state, delta);
  };
  const snapshots = () =>
    states.map((s): AdventurerSnapshot => ({
      id: s.id,
      position: { ...s.movement.position },
      tile: { ...s.movement.tile },
      facing: s.movement.facing,
      walking: s.movement.route.length > 0,
      phase: s.phase,
      currentSettlementId: s.current,
      previousSettlementId: s.previous,
      destinationSettlementId: s.destination
    }));
  return {
    tick,
    step,
    snapshots,
    ...createNpcRoster(states),
    ...createBattleCommitments(states, {
      defaultEdge: 'west',
      setRoute: (state, route, destination) => {
        state.movement.route = route;
        state.movement.destination = destination;
      },
      // Arrived allies recover to their settlement, by any walkable route.
      returnHome: (state) => {
        routeHome(state, false);
        state.phase = 'returning';
      }
    })
  };
}

export type AdventurerSimulation = ReturnType<typeof createAdventurerSimulation>;
