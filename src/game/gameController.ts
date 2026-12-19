import { planNavigation } from './pathfinding';
import {
  advanceMovement,
  createMovement,
  placeMovement,
  stopMovement,
  TILES_PER_SECOND
} from './movement';
import type { Point, TileReader, WorldMap } from './types';
import { acceptsPointer, tilePointFromPointer } from './input';
import { createAdventurerSimulation } from './adventurers';
import { tileAt } from './map';
import { createGoblinSimulation, type GoblinTarget } from './goblins';
import {
  advanceTurn,
  applyBattleCommand,
  createBattle,
  evaluateBattleOutcome
} from './battle/engine';
import { chooseGoblinCommand } from './battle/ai';
import { admitReinforcements, type BattleArrival } from './battle/reinforcements';
import { createCombatant } from './battle/rules';
import type {
  BattleCommand,
  BattleState,
  BattleNotice,
  BattleEvent,
  BattleTransition
} from './battle/types';
import { announceLevelUps, initialBattleNotice, reduceBattleNotice } from './battle/notice';
import { createCheckpointTracker } from './checkpoints';
import {
  createWorldBattleRegistry,
  type BattleId,
  type BattleSummary,
  type WorldBattle
} from './worldBattles';
import { createBattleRouteIndex } from './battleRoutes';
import { createBattleAftermath } from './battleAftermath';
import { createBattlePlayback, type BattleMoveEvent } from './battlePlayback';
import { captureBattleScene } from './battleScene';
import { findGoblinContact } from './encounters';
import { createNpcBattleRecruitment } from './npcBattleRecruitment';
import { createInventoryService } from './inventory/store';
import { STARTING_LOADOUTS } from './inventory/loadouts';
import type { ItemId, InventorySnapshot } from './inventory/types';
import type { InteractionState, RandomSource } from './interactions';
import { createExplorationActions } from './explorationActions';
import { createSearchKnowledge } from './searchKnowledge';
import { createSnapshotPublisher } from './snapshotPublisher';
import { hashString } from './seededRandom';
import { createActorStatsService, type ActorStatsSnapshot } from './stats/actorStats';
import type { Activity } from './stats/vitals';
import { battlePractice } from './stats/skills';
import { tileCenterInViewport, type WorldViewport } from './worldObservation';

export type GameMode = 'exploration' | 'battle' | 'result';
export type Encounter = { goblinId: string; tile: Point };
type SessionState =
  | { kind: 'exploration' }
  | { kind: 'battle'; battleId: BattleId }
  | { kind: 'result'; battle: BattleState };
export type PointerInput = {
  clientX: number;
  clientY: number;
  pointerType: string;
  button: number;
  rect: { left: number; top: number };
  camera: { x: number; y: number };
};
export type GameSnapshot = {
  mode: GameMode;
  battle: BattleState | null;
  battleBusy: boolean;
  battleNotice: BattleNotice | null;
  battles: BattleSummary[];
  selectedBattleId: BattleId | null;
  playerEntry: 'waiting' | 'admitted' | null;
  inventory: InventorySnapshot;
  interaction: InteractionState;
  /** Tiles where the player knows a search may be worthwhile. */
  searchCueTiles: Point[];
  searchCueRevision: number;
  /** The player's attributes, derived values, vitals and load. */
  player: ActorStatsSnapshot;
};
export const ENEMY_ACTION_DELAY_SECONDS = 0.9;
const STEP = 1 / 60;
/** Accumulated frame and step durations drift; treat a timer this close to its delay as due. */
const TIMER_TOLERANCE_SECONDS = 1e-9;
/** World time that passes when the player ends a battle turn. */
const WORLD_SECONDS_PER_PLAYER_TURN = 3;
/** World seconds between vitals updates; finer steps would only cost time. */
const VITALS_INTERVAL_SECONDS = 1;
/** Extra tiles a hungry goblin will spot prey from. */
const HUNGRY_HUNT_BONUS = 4;
/** Goblins rest (heal) this close to their nest. */
const NEST_REST_RADIUS = 3;
/** Nerve an NPC gains for fighting near home (goblins within this many tiles of the nest). */
const HOME_NERVE_BONUS = 2;
const NEST_DEFENCE_RADIUS = 6;
/** World seconds after escaping during which goblins neither chase nor engage the player. */
const ESCAPE_GRACE_SECONDS = 10;
/** Battle commands always defer turn and outcome to the controller's boundary. */
const DEFERRED = { deferTurn: true, deferOutcome: true } as const;
const unavailable = { ok: false as const, error: 'unavailable' as const };
type CommandResult = { ok: boolean };

/**
 * Coordinates one play session: exploration input, the fixed-step world
 * simulation, the battle the player is watching, and the commands the UI
 * may issue. Rules, rendering and bookkeeping live in the modules it wires.
 */
export function createGameController(
  map: WorldMap,
  tiles?: TileReader,
  options: { random?: RandomSource } = {}
) {
  const random = options.random ?? Math.random;
  const movement = createMovement(map.spawn);
  const reader = tiles ?? {
    width: map.width,
    height: map.height,
    getTile: (point: Point) => tileAt(map, point)
  };
  // Simulations read stats lazily: the stats service is created below.
  const speedFactor = (id: string) => stats.speedFactor(id);
  const adventurers = createAdventurerSimulation(map, reader, { speedFactor });
  const goblins = createGoblinSimulation({
    seed: map.seed,
    nests: map.goblinNests ?? [],
    tiles: reader,
    settlements: map.settlements,
    speedFactor,
    // Hunger makes goblins range farther for prey.
    detectionRadius: (id) => stats.noticeRadius(id) + (stats.isHungry(id) ? HUNGRY_HUNT_BONUS : 0)
  });
  let worldStep = 0;
  const registry = createWorldBattleRegistry();
  const battleRoutes = createBattleRouteIndex(reader);
  const inventoryService = createInventoryService();
  const searchKnowledge = createSearchKnowledge();
  const inventoryOf = (id: string) => inventoryService.inventory(id);
  const consume = (id: string, item: ItemId) =>
    Boolean(inventoryOf(id)?.count(item) && inventoryOf(id)!.remove(item, 1).ok);
  const stats = createActorStatsService({
    seed: map.seed ?? 0,
    variation: map.statVariation !== false,
    skillProgression: map.skillProgression !== false,
    load: (id) => {
      const inventory = inventoryOf(id);
      return inventory
        ? { weightGrams: inventory.weightGrams(), capacityGrams: inventory.capacityGrams() }
        : undefined;
    },
    consumeRation: (id) => consume(id, 'ration'),
    consumeBandage: (id) => consume(id, 'bandage')
  });
  const npcTile = (id: string, kind: 'adventurer' | 'goblin') => {
    let found: Point | undefined;
    (kind === 'goblin' ? goblins : adventurers).forEachActor((actorId, tile) => {
      if (actorId === id) found = { ...tile };
    });
    return found;
  };
  /** Battle stats from the stats service; NPCs fighting at home start steadier. */
  const profileFor = (id: string, kind: BattleArrival['kind']) => {
    const profile = stats.combatProfile(id, kind);
    if (kind === 'player') return profile;
    const tile = npcTile(id, kind);
    const home =
      tile && (kind === 'goblin' ? nearNest(id, tile, NEST_DEFENCE_RADIUS) : inSettlement(tile));
    return home ? { ...profile, maxNerve: profile.maxNerve + HOME_NERVE_BONUS } : profile;
  };
  /** Each battle rolls from its own stream, keyed by where and when it began. */
  const battleRng = (tile: Point) =>
    map.combatRolls === false
      ? undefined
      : hashString(map.seed ?? 0, `battle:${tile.col},${tile.row}:${worldStep}`);
  const checkpoints = createCheckpointTracker(map.spawn, map.settlements ?? [], reader);
  const playback = createBattlePlayback();
  const aftermath = createBattleAftermath({
    seed: map.seed ?? 0,
    registry,
    routes: battleRoutes,
    inventories: inventoryService,
    searchKnowledge,
    adventurers,
    goblins,
    stats
  });
  const recruitment = createNpcBattleRecruitment({
    map,
    tiles: reader,
    registry,
    routes: battleRoutes,
    adventurers,
    goblins,
    worldStep: () => worldStep,
    profileFor,
    battleRng,
    canRespond: (id) => !stats.isWounded(id) && !stats.isFatigued(id),
    noticeRadius: (id) => stats.noticeRadius(id)
  });

  const register = (id: string, kind: keyof typeof STARTING_LOADOUTS) => {
    stats.register(id, kind);
    return inventoryService.register(id, stats.capacityGrams(id)!, STARTING_LOADOUTS[kind].stacks);
  };
  const playerInventory = register('player', 'player');
  for (const actor of adventurers.snapshots()) register(actor.id, 'adventurer');
  // Nests never move, so each goblin's resting place is fixed for the session.
  const nests = new Map((map.goblinNests ?? []).map((nest) => [nest.id, nest]));
  const goblinNest = new Map<string, Point>();
  for (const actor of goblins.snapshots()) {
    register(actor.id, 'goblin');
    const nest = nests.get(actor.nestId);
    if (nest) goblinNest.set(actor.id, { col: nest.col, row: nest.row });
  }

  let session: SessionState = { kind: 'exploration' };
  let battleNotice: BattleNotice | null = null;
  const actions = createExplorationActions({
    movement,
    tiles: reader,
    inventories: inventoryService,
    searchKnowledge,
    stats,
    random,
    isExploring: () => session.kind === 'exploration'
  });
  let worldViewport: WorldViewport | null = null;
  // A command can spend the last available action at the same time as it
  // moves.  Its rules state is committed immediately, but the next turn must
  // wait until the visible route has finished.
  let pendingBoundary: { battleId: BattleId; advanceWorld: boolean } | undefined;

  const isCommitted = (actorId: string) => registry.membership(actorId) !== undefined;
  const selected = () => (session.kind === 'battle' ? registry.get(session.battleId) : undefined);

  // ---- Snapshots ---------------------------------------------------------

  const snapshot = (): GameSnapshot => {
    const active = selected();
    const battle = active
      ? structuredClone(active.battle)
      : session.kind === 'result'
        ? structuredClone(session.battle)
        : null;
    const pose = playback.poseFor(active?.id);
    if (battle && pose) battle.visual = pose;
    const member = registry.membership('player');
    const playerEntry =
      member && member.battleId === active?.id
        ? member.stage === 'participating'
          ? 'admitted'
          : 'waiting'
        : null;
    const cues = searchKnowledge.snapshot();
    return {
      mode: session.kind,
      battle,
      battleBusy: playback.isShowing(active?.id),
      battleNotice,
      battles: registry.summaries(),
      selectedBattleId: active?.id ?? null,
      playerEntry,
      inventory: playerInventory.snapshot(),
      interaction: structuredClone(actions.state()),
      searchCueTiles: cues.tiles,
      searchCueRevision: cues.revision,
      player: stats.snapshot('player')!
    };
  };
  const publisher = createSnapshotPublisher(snapshot);
  const notify = publisher.publish;
  /** Publishes after a command that reports success, and passes its result through. */
  const notifyIf = <R extends boolean | CommandResult>(result: R): R => {
    if (typeof result === 'boolean' ? result : result.ok) notify();
    return result;
  };
  let cueCache: { revision: number; tiles: Point[] } | undefined;
  const searchCueTiles = (): readonly Readonly<Point>[] => {
    if (cueCache?.revision !== searchKnowledge.revision()) cueCache = searchKnowledge.snapshot();
    return cueCache.tiles;
  };

  // ---- Starting and joining battles --------------------------------------

  // Tiles and positions are replaced, never mutated, so live values are safe
  // to share here and avoid a full adventurer snapshot on every step.
  /** The world step until which a player who escaped is left alone. */
  let escapeGraceUntil = -1;
  const inEscapeGrace = () => worldStep < escapeGraceUntil;
  const npcTargets = () => {
    const targets: GoblinTarget[] = [];
    if (!isCommitted('player') && !inEscapeGrace())
      targets.push({
        id: 'player',
        kind: 'player',
        tile: movement.tile,
        position: { ...movement.position }
      });
    adventurers.forEachActor((id, tile, position) => {
      if (!isCommitted(id)) targets.push({ id, kind: 'adventurer', tile, position });
    });
    return targets;
  };
  const watchBattle = (battleId: BattleId, notice: BattleNotice) => {
    // Entering the battle screen is enough to know its location, even before admission.
    searchKnowledge.rememberBattle(battleId);
    actions.reset();
    session = { kind: 'battle', battleId };
    battleNotice = notice;
  };
  const beginPlayerBattle = (goblinId: string, tile = movement.tile) => {
    if (isCommitted('player')) return registry.at(tile);
    placeMovement(movement, tile);
    const value = registry.create(
      tile,
      createBattle(
        [
          createCombatant(
            'player',
            'player',
            { col: 2, row: 4 },
            'player',
            profileFor('player', 'player')
          ),
          createCombatant(
            goblinId,
            'goblin',
            { col: 6, row: 4 },
            'goblin',
            profileFor(goblinId, 'goblin')
          )
        ],
        captureBattleScene(reader, map, tile),
        battleRng(tile)
      )
    );
    goblins.holdForBattle(goblinId);
    watchBattle(value.id, initialBattleNotice());
    recruitment.refreshResponders();
    return value;
  };
  const joinBattle = (value: WorldBattle) => {
    if (isCommitted('player')) return;
    stopMovement(movement);
    registry.queue(value.id, recruitment.arrivalFor('player', 'player'));
    watchBattle(value.id, {
      message: 'Joining the battle at the next turn boundary.',
      revision: 0,
      role: 'status'
    });
  };
  const resolveContacts = () => {
    if (!isCommitted('player')) {
      const here = registry.at(movement.tile);
      if (here && !registry.hasFled(here.id, 'player')) {
        joinBattle(here);
        return;
      }
      const goblin = inEscapeGrace()
        ? undefined
        : findGoblinContact(movement.tile, goblins, isCommitted);
      if (goblin) {
        beginPlayerBattle(goblin);
        return;
      }
    }
    recruitment.resolveContacts();
  };

  // ---- Battle progression ------------------------------------------------

  const admit = (value: WorldBattle) => {
    const traveling = (arrival: BattleArrival) =>
      registry.membership(arrival.id)?.stage === 'traveling';
    const ready = value.arrivals.filter((arrival) => !traveling(arrival));
    const events: BattleEvent[] = [];
    value.arrivals = [
      ...value.arrivals.filter(traveling),
      ...admitReinforcements(value.battle, ready, events, profileFor)
    ];
    for (const event of events)
      if (event.kind === 'combatant-joined') {
        registry.setStage(event.actorId, 'participating');
        if (value.id === selected()?.id)
          battleNotice = reduceBattleNotice(battleNotice ?? initialBattleNotice(), [event]);
      }
    if (events.length) value.battle.log = [...value.battle.log, ...events].slice(-50);
  };
  /** Defeat returns the player to their checkpoint fully restored. */
  const respawnPlayer = () => {
    placeMovement(movement, checkpoints.resolve());
    stats.restoreFull('player');
  };
  const showResult = (result: BattleState) => {
    session = { kind: 'result', battle: result };
    battleNotice = null;
  };
  const complete = (value: WorldBattle) => {
    if (!value.battle.outcome) return;
    const isSelected = selected()?.id === value.id;
    const playerDead = value.battle.combatants.player?.hp === 0;
    const result = structuredClone(value.battle);
    aftermath.dissolve(value);
    if (!isSelected) return;
    if (playerDead) respawnPlayer();
    showResult(result);
  };
  /** Removes a fallen player from a battle their allies may keep fighting. */
  const removeDefeatedPlayer = (value: WorldBattle) => {
    const player = value.battle.combatants.player;
    if (!player || player.hp > 0) return false;
    const result = structuredClone(value.battle);
    result.outcome = 'defeat';
    result.phase = 'finished';
    delete value.battle.combatants.player;
    value.battle.turnOrder = value.battle.turnOrder.filter((id) => id !== 'player');
    registry.release('player');
    respawnPlayer();
    value.battle.outcome = evaluateBattleOutcome(value.battle);
    if (value.battle.outcome) aftermath.dissolve(value);
    else if (value.battle.activeId === 'player') advanceTurn(value.battle, []);
    showResult(result);
    return true;
  };
  /** The player left from an edge: they keep their wounds; allies fight on without them. */
  const escapePlayer = (value: WorldBattle) => {
    escapeGraceUntil = worldStep + Math.round(ESCAPE_GRACE_SECONDS / STEP);
    const result = structuredClone(value.battle);
    result.outcome = 'escaped';
    result.phase = 'finished';
    const outcome = evaluateBattleOutcome(value.battle);
    if (outcome) {
      value.battle.outcome = outcome;
      value.battle.phase = 'finished';
      aftermath.dissolve(value);
    } else if (value.battle.phase === 'between-turns') advanceTurn(value.battle, []);
    showResult(result);
  };
  /** Between turns: admit reinforcements, then finish the battle or start the next turn. */
  const resolveTurnBoundary = (value: WorldBattle) => {
    admit(value);
    const outcome = evaluateBattleOutcome(value.battle);
    if (outcome) {
      value.battle.outcome = outcome;
      value.battle.phase = 'finished';
      complete(value);
      return;
    }
    advanceTurn(value.battle, []);
  };
  const completePlayback = () => {
    const boundary = pendingBoundary;
    pendingBoundary = undefined;
    if (!boundary || selected()?.id !== boundary.battleId) return;
    const value = registry.get(boundary.battleId);
    if (!value) return;
    if (boundary.advanceWorld) advanceWorld(WORLD_SECONDS_PER_PLAYER_TURN, value.id);
    if (selected()?.id === value.id) resolveTurnBoundary(value);
  };
  /** Commit an engine transition and apply the controller-level consequences.
   * Background battles pass visible=false, leaving their simulation headless. */
  const applyTransition = (
    value: WorldBattle,
    transition: BattleTransition,
    visible: boolean,
    advanceWorldOnBoundary = false
  ) => {
    if ('error' in transition) return false;
    value.battle = transition.state;
    // Practice first: a fallen NPC's record is removed below.
    const levelUps = battlePractice(transition.events, value.battle.combatants).flatMap(
      ({ actorId, skill, xp }) => stats.practice(actorId, skill, xp) ?? []
    );
    let lethalAttack = false;
    let turnEnded = false;
    let playerFled = false;
    let move: BattleMoveEvent | undefined;
    for (const event of transition.events) {
      if (event.kind === 'attack' && event.remainingHp === 0) {
        lethalAttack = true;
        aftermath.retireFallen(
          value,
          event.targetId,
          value.battle.combatants[event.targetId]?.kind
        );
      } else if (event.kind === 'fled') {
        const combatant = value.battle.combatants[event.actorId];
        if (combatant) aftermath.retreat(value, combatant);
        if (event.actorId === 'player') playerFled = true;
      } else if (event.kind === 'turn-ended') turnEnded = true;
      else if (event.kind === 'move') move ??= event;
    }
    if (visible)
      battleNotice = announceLevelUps(
        reduceBattleNotice(battleNotice ?? initialBattleNotice(), transition.events),
        levelUps.filter((levelUp) => levelUp.actorId === 'player')
      );
    // The player command path advances world time for an ordinary turn
    // boundary. A terminal attack resolves immediately and must not advance
    // the world before showing the result.
    const shouldAdvanceWorld = advanceWorldOnBoundary && !lethalAttack;
    if (visible && move) playback.begin(value.id, move);
    if (visible && playerFled) {
      escapePlayer(value);
      return true;
    }
    if (visible && removeDefeatedPlayer(value)) return true;
    if (!turnEnded && !lethalAttack) return true;
    if (visible && move) {
      pendingBoundary = { battleId: value.id, advanceWorld: shouldAdvanceWorld };
      return true;
    }
    if (shouldAdvanceWorld) advanceWorld(WORLD_SECONDS_PER_PLAYER_TURN, value.id);
    if ((!visible || selected()?.id === value.id) && registry.get(value.id))
      resolveTurnBoundary(value);
    return true;
  };
  /** Accumulates AI think time and returns the AI's transition once due. */
  const nextAiTransition = (value: WorldBattle, seconds: number) => {
    const actor = value.battle.combatants[value.battle.activeId];
    if (actor?.control !== 'ai') return undefined;
    value.aiWait += seconds;
    if (value.aiWait + TIMER_TOLERANCE_SECONDS < ENEMY_ACTION_DELAY_SECONDS) return undefined;
    value.aiWait = 0;
    return applyBattleCommand(value.battle, chooseGoblinCommand(value.battle), DEFERRED);
  };
  const advanceBackgroundBattles = (dt: number, skip?: BattleId) => {
    for (const value of registry.all()) {
      if (value.id === skip || value.battle.outcome) continue;
      admit(value);
      const transition = nextAiTransition(value, dt);
      if (transition) applyTransition(value, transition, false);
    }
  };
  const advanceWatchedBattle = (value: WorldBattle, elapsed: number) => {
    if (playback.isActive()) {
      if (playback.advance(elapsed)) completePlayback();
      notify();
      return;
    }
    admit(value);
    const transition = nextAiTransition(value, elapsed);
    if (transition && applyTransition(value, transition, true)) notify();
  };

  // ---- World simulation --------------------------------------------------

  let vitalsClock = 0;
  const activities = new Map<string, Activity>();
  const inSettlement = (tile: Point) => reader.getTile(tile)?.settlementId !== undefined;
  const nearNest = (id: string, tile: Point, radius = NEST_REST_RADIUS) => {
    const nest = goblinNest.get(id);
    return Boolean(nest && (nest.col - tile.col) ** 2 + (nest.row - tile.row) ** 2 <= radius ** 2);
  };
  /** Advances vitals once per interval. Actors committed to a battle stay frozen. */
  const advanceVitals = (dt: number) => {
    vitalsClock += dt;
    if (vitalsClock + TIMER_TOLERANCE_SECONDS < VITALS_INTERVAL_SECONDS) return;
    vitalsClock = Math.max(0, vitalsClock - VITALS_INTERVAL_SECONDS);
    activities.clear();
    if (!isCommitted('player'))
      activities.set(
        'player',
        movement.route.length ? 'walking' : inSettlement(movement.tile) ? 'resting' : 'idle'
      );
    adventurers.forEachActor((id, tile, _position, _facing, walking) => {
      if (!isCommitted(id))
        activities.set(id, walking ? 'walking' : inSettlement(tile) ? 'resting' : 'idle');
    });
    goblins.forEachActor((id, tile, _position, _facing, walking) => {
      if (!isCommitted(id))
        activities.set(id, walking ? 'walking' : nearNest(id, tile) ? 'resting' : 'idle');
    });
    stats.tick(VITALS_INTERVAL_SECONDS, (id) => activities.get(id));
  };

  const advanceWorld = (
    seconds: number,
    selectedId?: BattleId,
    afterContacts?: (dt: number) => void
  ) => {
    const steps = Math.round(seconds / STEP);
    for (let index = 0; index < steps && session.kind !== 'result'; index += 1) {
      const dt = STEP;
      worldStep++;
      advanceMovement(movement, dt, TILES_PER_SECOND * stats.speedFactor('player'));
      checkpoints.visit(movement.tile);
      resolveContacts();
      recruitment.refreshResponders();
      adventurers.step(dt);
      goblins.step(dt, npcTargets());
      for (const value of registry.all()) recruitment.collectResponses(value);
      resolveContacts();
      afterContacts?.(dt);
      recruitment.refreshResponders();
      advanceBackgroundBattles(dt, selectedId);
      advanceVitals(dt);
    }
  };
  const tick = (deltaSeconds: number) => {
    const elapsed = Math.max(0, deltaSeconds);
    if (session.kind === 'result') return;
    if (session.kind === 'battle') {
      const value = selected();
      if (value) advanceWatchedBattle(value, elapsed);
      else session = { kind: 'exploration' };
      return;
    }
    if (!elapsed) {
      advanceMovement(movement, 0);
      resolveContacts();
      return;
    }
    if (actions.isSearching()) {
      advanceWorld(elapsed, undefined, actions.advanceSearchStep);
      notify();
      return;
    }
    // Settle before world contacts, so an open inventory never leaves a route running.
    actions.settleInventoryPause();
    advanceWorld(elapsed);
    notify();
  };

  // ---- Player commands ---------------------------------------------------

  const requestDestination = (requested: Point) => {
    if (!actions.acceptsRoutes()) return null;
    const plan = planNavigation(reader, movement.tile, requested);
    if (!plan) return null;
    movement.route = plan.route;
    movement.destination = plan.destination;
    return plan.destination;
  };
  const pointerDown = (input: PointerInput) => {
    if (!acceptsPointer(input.pointerType, input.button)) return null;
    const requested = tilePointFromPointer(input);
    if (actions.tapTile(requested) === 'route') return requestDestination(requested);
    notify();
    return requested;
  };
  const dispatchBattle = (command: BattleCommand) => {
    const value = selected();
    if (!value || playback.isActive()) return false;
    const transition = applyBattleCommand(value.battle, command, DEFERRED);
    const applied = applyTransition(value, transition, true, true);
    if (applied) notify();
    return applied;
  };
  const continueFromResult = () => {
    if (session.kind !== 'result') return;
    session = { kind: 'exploration' };
    notify();
  };
  const dropActorItem = (actorId: string, id: ItemId, quantity: number) => {
    if (actorId === 'player' || isCommitted(actorId)) return unavailable;
    const actor = [...adventurers.snapshots(), ...goblins.snapshots()].find(
      (value) => value.id === actorId
    );
    if (!actor) return unavailable;
    const result = inventoryService.drop(actorId, actor.tile, id, quantity);
    const seen =
      session.kind === 'exploration' &&
      worldViewport &&
      tileCenterInViewport(actor.tile, worldViewport);
    if (result.ok && seen) searchKnowledge.markTile(actor.tile);
    return notifyIf(result);
  };

  return {
    movement,
    pointerDown,
    requestDestination,
    tick,
    adventurers,
    goblins,
    checkpoints,
    battles: registry,
    /** Starts a player battle outside the simulation and publishes it, because
     * the battle screen only refreshes on its own when an action happens. */
    startBattleForTest: (id: string) => {
      const battle = beginPlayerBattle(id);
      notify();
      return battle;
    },
    get mode() {
      return session.kind;
    },
    get battle() {
      return selected()?.battle ?? (session.kind === 'result' ? session.battle : null);
    },
    dispatchBattle,
    continueFromResult,
    subscribe: publisher.subscribe,
    getSnapshot: snapshot,
    /** Renderer reads: live, uncloned values that callers must not mutate. */
    battleSummaries: () => registry.summaries(),
    searchCueTiles,
    interactionState: actions.state,
    inventory: () => playerInventory.snapshot(),
    openInventory: actions.openInventory,
    closeInventory: actions.closeInventory,
    dropItem: (id: ItemId, quantity: number) => notifyIf(actions.dropItem(id, quantity)),
    useItem: (id: ItemId) => notifyIf(actions.useItem(id)),
    /** Attributes and vitals of any living actor, for tests and inspection. */
    statsFor: (actorId: string) => stats.snapshot(actorId) ?? null,
    stats,
    startSearch: () => notifyIf(actions.beginSearch()),
    closeInteraction: () => notifyIf(actions.dismiss()),
    takeFoundItem: (id: ItemId, quantity: number) => notifyIf(actions.takeFoundItem(id, quantity)),
    groundAt: inventoryService.groundAt,
    inventoryFor: (actorId: string) => inventoryService.inventory(actorId)?.snapshot() ?? null,
    dropActorItem,
    /** Called by the map projection after it has actually displayed active battles. */
    observeBattles: (ids: readonly BattleId[]) => {
      if (session.kind !== 'exploration') return;
      for (const id of ids) if (registry.get(id)) searchKnowledge.rememberBattle(id);
    },
    /** World-space CSS-pixel viewport, used only for observation at event time. */
    setWorldViewport: (bounds: WorldViewport | null) => {
      worldViewport = bounds ? { ...bounds } : null;
    }
  };
}
export type GameController = ReturnType<typeof createGameController>;
