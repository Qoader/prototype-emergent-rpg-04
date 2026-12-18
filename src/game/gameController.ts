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
import { initialBattleNotice, reduceBattleNotice } from './battle/notice';
import { createCheckpointTracker } from './checkpoints';
import {
  createWorldBattleRegistry,
  type BattleId,
  type BattleMemberStage,
  type BattleSummary,
  type WorldBattle
} from './worldBattles';
import { createBattleRouteIndex } from './battleRoutes';
import { createBattleAftermath } from './battleAftermath';
import { createBattlePlayback, type BattleMoveEvent } from './battlePlayback';
import { captureBattleScene } from './battleScene';
import { findGoblinContact, findTileContacts } from './encounters';
import { createInventoryService } from './inventory/store';
import { STARTING_LOADOUTS } from './inventory/loadouts';
import type { ItemId, InventorySnapshot } from './inventory/types';
import {
  advanceSearch,
  noInteraction,
  openTileActions,
  startSearch,
  takeFoundStack,
  type InteractionState,
  type RandomSource
} from './interactions';
import { createSearchKnowledge } from './searchKnowledge';
import { createSnapshotPublisher } from './snapshotPublisher';
import { tileCenterInViewport, type WorldViewport } from './worldObservation';
import { samePoint } from './worldCoordinates';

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
};
export const ENEMY_ACTION_DELAY_SECONDS = 0.9;
const STEP = 1 / 60;
/** Accumulated frame and step durations drift; treat a timer this close to its delay as due. */
const TIMER_TOLERANCE_SECONDS = 1e-9;
/** World time that passes when the player ends a battle turn. */
const WORLD_SECONDS_PER_PLAYER_TURN = 3;
const NPC_KINDS = ['adventurer', 'goblin'] as const;
type NpcKind = (typeof NPC_KINDS)[number];
const APPROACH_EDGE = {
  player: 'west',
  adventurer: 'west',
  goblin: 'east'
} as const satisfies Record<BattleArrival['kind'], BattleArrival['approachEdge']>;
/** Battle commands always defer turn and outcome to the controller's boundary. */
const DEFERRED = { deferTurn: true, deferOutcome: true } as const;
const unavailable = { ok: false as const, error: 'unavailable' as const };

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
  const adventurers = createAdventurerSimulation(map, reader);
  const goblins = createGoblinSimulation({
    seed: map.seed,
    nests: map.goblinNests ?? [],
    tiles: reader,
    settlements: map.settlements
  });
  const npcs = { adventurer: adventurers, goblin: goblins };
  const registry = createWorldBattleRegistry();
  const battleRoutes = createBattleRouteIndex(reader);
  const inventoryService = createInventoryService();
  const searchKnowledge = createSearchKnowledge();
  const checkpoints = createCheckpointTracker(map.spawn, map.settlements ?? [], reader);
  const playback = createBattlePlayback();
  const aftermath = createBattleAftermath({
    seed: map.seed ?? 0,
    registry,
    routes: battleRoutes,
    inventories: inventoryService,
    searchKnowledge,
    adventurers,
    goblins
  });

  const register = (id: string, kind: keyof typeof STARTING_LOADOUTS) =>
    inventoryService.register(
      id,
      STARTING_LOADOUTS[kind].capacityGrams,
      STARTING_LOADOUTS[kind].stacks
    );
  const playerInventory = register('player', 'player');
  for (const kind of NPC_KINDS)
    for (const actor of npcs[kind].snapshots()) register(actor.id, kind);

  let session: SessionState = { kind: 'exploration' };
  let battleNotice: BattleNotice | null = null;
  let interaction: InteractionState = noInteraction();
  let inventoryPause = false;
  let inventorySessionOpen = false;
  let worldViewport: WorldViewport | null = null;
  let worldStep = 0;
  // A command can spend the last available action at the same time as it
  // moves.  Its rules state is committed immediately, but the next turn must
  // wait until the visible route has finished.
  let pendingBoundary: { battleId: BattleId; advanceWorld: boolean } | undefined;

  const closeInteraction = () => {
    interaction = noInteraction();
  };
  const closeInventorySession = () => {
    inventoryPause = false;
    inventorySessionOpen = false;
  };
  const isCommitted = (actorId: string) => registry.membership(actorId) !== undefined;
  const selected = () => (session.kind === 'battle' ? registry.get(session.battleId) : undefined);
  const arrivalFor = (id: string, kind: BattleArrival['kind']): BattleArrival => ({
    id,
    kind,
    approachEdge: APPROACH_EDGE[kind],
    arrivalStep: worldStep
  });
  /** Queues an NPC already standing on a battle's tile and holds it there. */
  const enlistNpc = (battleId: BattleId, id: string, kind: NpcKind) => {
    if (registry.queue(battleId, arrivalFor(id, kind))) npcs[kind].holdForBattle(id);
  };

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
      interaction: structuredClone(interaction),
      searchCueTiles: cues.tiles,
      searchCueRevision: cues.revision
    };
  };
  const publisher = createSnapshotPublisher(snapshot);
  const notify = publisher.publish;
  let cueCache: { revision: number; tiles: Point[] } | undefined;
  const searchCueTiles = (): readonly Readonly<Point>[] => {
    if (cueCache?.revision !== searchKnowledge.revision()) cueCache = searchKnowledge.snapshot();
    return cueCache.tiles;
  };

  // ---- Starting and joining battles --------------------------------------

  // Tiles and positions are replaced, never mutated, so live values are safe
  // to share here and avoid a full adventurer snapshot on every step.
  const npcTargets = () => {
    const targets: GoblinTarget[] = [];
    if (!isCommitted('player'))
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
    closeInventorySession();
    closeInteraction();
    session = { kind: 'battle', battleId };
    battleNotice = notice;
  };
  const beginPlayerBattle = (goblinId: string, tile = movement.tile) => {
    if (isCommitted('player')) return registry.at(tile);
    placeMovement(movement, tile);
    const value = registry.create(
      tile,
      createBattle(goblinId, captureBattleScene(reader, map, tile))
    );
    goblins.holdForBattle(goblinId);
    watchBattle(value.id, initialBattleNotice());
    battleRoutes.advance(registry.all());
    assignResponders();
    return value;
  };
  const beginNpcBattle = (tile: Point, adventurerId: string, goblinId: string) => {
    if (registry.at(tile) || isCommitted(adventurerId) || isCommitted(goblinId)) return;
    const battle = createBattle(
      [
        createCombatant(adventurerId, 'player', { col: 2, row: 4 }, 'adventurer'),
        createCombatant(goblinId, 'goblin', { col: 6, row: 4 })
      ],
      captureBattleScene(reader, map, tile)
    );
    registry.create(tile, battle);
    adventurers.holdForBattle(adventurerId);
    goblins.holdForBattle(goblinId);
  };
  const joinBattle = (value: WorldBattle) => {
    if (isCommitted('player')) return;
    stopMovement(movement);
    registry.queue(value.id, arrivalFor('player', 'player'));
    watchBattle(value.id, {
      message: 'Joining the battle at the next turn boundary.',
      revision: 0,
      role: 'status'
    });
  };
  const resolveContacts = () => {
    if (!isCommitted('player')) {
      const here = registry.at(movement.tile);
      if (here) {
        joinBattle(here);
        return;
      }
      const goblin = findGoblinContact(movement.tile, goblins, isCommitted);
      if (goblin) {
        beginPlayerBattle(goblin);
        return;
      }
    }
    // Arriving alone at an occupied battle tile is still a reinforcement.
    // Queueing never creates a battle, so with none active there is nothing to join.
    if (registry.count())
      for (const kind of NPC_KINDS)
        npcs[kind].forEachActor((id, tile) => {
          if (isCommitted(id)) return;
          const battle = registry.at(tile);
          if (battle) enlistNpc(battle.id, id, kind);
        });
    for (const contact of findTileContacts(adventurers, goblins, isCommitted)) {
      const [leadAdventurer, ...otherAdventurers] = contact.adventurers;
      const [leadGoblin, ...otherGoblins] = contact.goblins;
      beginNpcBattle(contact.tile, leadAdventurer!, leadGoblin!);
      const battle = registry.at(contact.tile);
      if (!battle) continue;
      for (const id of otherAdventurers) enlistNpc(battle.id, id, 'adventurer');
      for (const id of otherGoblins) enlistNpc(battle.id, id, 'goblin');
    }
  };
  /** Sends free NPCs near a battle walking toward it. Never creates or removes a battle. */
  const assignResponders = () => {
    if (map.disableBattleResponses || !registry.count()) return;
    const battles = registry.all();
    for (const kind of NPC_KINDS)
      npcs[kind].forEachActor((id, tile) => {
        if (isCommitted(id)) return;
        const response = battleRoutes.nearestResponse(tile, battles);
        if (!response) return;
        const { battle, route, distance } = response;
        if (npcs[kind].respondToBattleFor(id, battle.id, battle.tile, route))
          registry.queue(battle.id, arrivalFor(id, kind), distance ? 'traveling' : 'waiting');
      });
  };
  /** Registers responders' progress; arrived travelers become eligible for placement. */
  const collectResponses = (value: WorldBattle) => {
    const leadGoblin = value.battle.turnOrder.find(
      (id) => value.battle.combatants[id]?.kind === 'goblin'
    );
    const responses = NPC_KINDS.map((kind) => ({ kind, list: npcs[kind].battleResponses() }));
    for (const { kind, list } of responses)
      for (const response of list) {
        if (response.battleId !== value.id || isCommitted(response.id)) continue;
        if (kind === 'goblin' && response.id === leadGoblin) continue;
        const stage: BattleMemberStage = response.arrived ? 'waiting' : 'traveling';
        registry.queue(value.id, { ...response, kind, arrivalStep: worldStep }, stage);
      }
    // Travelers are represented in the registry from commitment time; once
    // their simulation reports arrival they become eligible for placement.
    for (const { kind, list } of responses)
      for (const response of list) {
        const member = registry.membership(response.id);
        if (!member || member.battleId !== value.id || !response.arrived) continue;
        if (value.battle.combatants[response.id]) continue;
        registry.setStage(response.id, 'waiting');
        if (!value.arrivals.some((arrival) => arrival.id === response.id))
          value.arrivals.push({ ...response, kind, arrivalStep: worldStep });
      }
  };

  // ---- Battle progression ------------------------------------------------

  const admit = (value: WorldBattle) => {
    const traveling = (arrival: BattleArrival) =>
      registry.membership(arrival.id)?.stage === 'traveling';
    const ready = value.arrivals.filter((arrival) => !traveling(arrival));
    const events: BattleEvent[] = [];
    value.arrivals = [
      ...value.arrivals.filter(traveling),
      ...admitReinforcements(value.battle, ready, events)
    ];
    for (const event of events)
      if (event.kind === 'combatant-joined') {
        registry.setStage(event.actorId, 'participating');
        if (value.id === selected()?.id)
          battleNotice = reduceBattleNotice(battleNotice ?? initialBattleNotice(), [event]);
      }
    if (events.length) value.battle.log = [...value.battle.log, ...events].slice(-50);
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
    if (playerDead) placeMovement(movement, checkpoints.resolve());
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
    placeMovement(movement, checkpoints.resolve());
    value.battle.outcome = evaluateBattleOutcome(value.battle);
    if (value.battle.outcome) aftermath.dissolve(value);
    else if (value.battle.activeId === 'player') advanceTurn(value.battle, []);
    showResult(result);
    return true;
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
    let lethalAttack = false;
    let turnEnded = false;
    let move: BattleMoveEvent | undefined;
    for (const event of transition.events) {
      if (event.kind === 'attack' && event.remainingHp === 0) {
        lethalAttack = true;
        aftermath.retireFallen(
          value,
          event.targetId,
          value.battle.combatants[event.targetId]?.kind
        );
      } else if (event.kind === 'turn-ended') turnEnded = true;
      else if (event.kind === 'move') move ??= event;
    }
    if (visible)
      battleNotice = reduceBattleNotice(battleNotice ?? initialBattleNotice(), transition.events);
    // The player command path advances world time for an ordinary turn
    // boundary. A terminal attack resolves immediately and must not advance
    // the world before showing the result.
    const shouldAdvanceWorld = advanceWorldOnBoundary && !lethalAttack;
    if (visible && move) playback.begin(value.id, move);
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

  const advanceWorld = (
    seconds: number,
    selectedId?: BattleId,
    afterContacts?: (dt: number) => void
  ) => {
    const steps = Math.round(seconds / STEP);
    for (let index = 0; index < steps && session.kind !== 'result'; index += 1) {
      const dt = STEP;
      worldStep++;
      advanceMovement(movement, dt);
      checkpoints.visit(movement.tile);
      resolveContacts();
      battleRoutes.advance(registry.all());
      assignResponders();
      adventurers.step(dt);
      goblins.step(dt, npcTargets());
      for (const value of registry.all()) collectResponses(value);
      resolveContacts();
      afterContacts?.(dt);
      battleRoutes.advance(registry.all());
      assignResponders();
      advanceBackgroundBattles(dt, selectedId);
    }
  };
  const advanceSearchStep = (dt: number) => {
    if (interaction.kind !== 'searching') return;
    const searching = interaction;
    interaction = advanceSearch(
      interaction,
      dt,
      inventoryService.groundAt(interaction.tile),
      random
    );
    if (interaction.kind === 'results')
      searchKnowledge.completeSearch(searching.tile, interaction.foundAny);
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
    if (interaction.kind === 'searching') {
      advanceWorld(elapsed, undefined, advanceSearchStep);
      notify();
      return;
    }
    if (inventoryPause && movement.route.length) {
      // Inventory never strands the player between tiles: finish precisely the
      // current edge, then discard the remaining route before world contacts.
      advanceMovement(movement, 1 / TILES_PER_SECOND);
      stopMovement(movement);
    }
    advanceWorld(elapsed);
    notify();
  };

  // ---- Player commands ---------------------------------------------------

  const requestDestination = (requested: Point) => {
    if (session.kind !== 'exploration' || inventoryPause || interaction.kind !== 'none')
      return null;
    const plan = planNavigation(reader, movement.tile, requested);
    if (!plan) return null;
    movement.route = plan.route;
    movement.destination = plan.destination;
    return plan.destination;
  };
  const pointerDown = (input: PointerInput) => {
    if (!acceptsPointer(input.pointerType, input.button)) return null;
    const requested = tilePointFromPointer(input);
    if (interaction.kind === 'menu' && !samePoint(requested, movement.tile)) {
      closeInteraction();
      return requestDestination(requested);
    }
    if (
      session.kind === 'exploration' &&
      interaction.kind === 'none' &&
      !movement.route.length &&
      samePoint(requested, movement.tile)
    ) {
      interaction = openTileActions(requested, Boolean(reader.getTile(requested)?.walkable));
      notify();
      return requested;
    }
    return requestDestination(requested);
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
  const openInventory = () => {
    if (session.kind !== 'exploration' || interaction.kind !== 'none') return false;
    inventoryPause = true;
    inventorySessionOpen = true;
    if (!movement.route.length) movement.destination = null;
    return true;
  };
  const dropItem = (id: ItemId, quantity: number) => {
    if (session.kind !== 'exploration' || !inventorySessionOpen || movement.route.length)
      return unavailable;
    const result = inventoryService.drop('player', movement.tile, id, quantity);
    if (result.ok) {
      searchKnowledge.markTile(movement.tile);
      notify();
    }
    return result;
  };
  const beginSearch = () => {
    if (session.kind !== 'exploration' || inventorySessionOpen || interaction.kind === 'searching')
      return false;
    interaction = startSearch(interaction);
    if (interaction.kind !== 'searching') return false;
    stopMovement(movement);
    notify();
    return true;
  };
  const dismissInteraction = () => {
    if (interaction.kind === 'searching') return false;
    closeInteraction();
    notify();
    return true;
  };
  const takeFoundItem = (id: ItemId, quantity: number) => {
    if (session.kind !== 'exploration' || interaction.kind !== 'results') return unavailable;
    const found = interaction.found.find((stack) => stack.id === id)?.quantity ?? 0;
    if (quantity > found) return { ok: false as const, error: 'missing-item' as const };
    const result = inventoryService.takeGround('player', interaction.tile, id, quantity);
    if (result.ok) {
      interaction = takeFoundStack(interaction, id, quantity);
      notify();
    }
    return result;
  };
  const dropActorItem = (actorId: string, id: ItemId, quantity: number) => {
    if (actorId === 'player' || isCommitted(actorId)) return unavailable;
    const actor = [...adventurers.snapshots(), ...goblins.snapshots()].find(
      (value) => value.id === actorId
    );
    if (!actor) return unavailable;
    const result = inventoryService.drop(actorId, actor.tile, id, quantity);
    if (result.ok) {
      if (
        session.kind === 'exploration' &&
        worldViewport &&
        tileCenterInViewport(actor.tile, worldViewport)
      )
        searchKnowledge.markTile(actor.tile);
      notify();
    }
    return result;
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
    interactionState: (): Readonly<InteractionState> => interaction,
    inventory: () => playerInventory.snapshot(),
    openInventory,
    closeInventory: closeInventorySession,
    dropItem,
    startSearch: beginSearch,
    closeInteraction: dismissInteraction,
    takeFoundItem,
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
