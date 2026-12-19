import type { AdventurerSimulation } from './adventurers';
import { createBattle } from './battle/engine';
import type { BattleArrival } from './battle/reinforcements';
import { createCombatant } from './battle/rules';
import type { BattleRouteIndex } from './battleRoutes';
import { captureBattleScene } from './battleScene';
import { findTileContacts } from './encounters';
import type { GoblinSimulation } from './goblins';
import type { CombatProfile } from './stats/actorStats';
import type { Point, TileReader, WorldMap } from './types';
import type { BattleId, BattleMemberStage, WorldBattle, WorldBattleRegistry } from './worldBattles';

export const NPC_KINDS = ['adventurer', 'goblin'] as const;
export type NpcKind = (typeof NPC_KINDS)[number];
const APPROACH_EDGE = {
  player: 'west',
  adventurer: 'west',
  goblin: 'east'
} as const satisfies Record<BattleArrival['kind'], BattleArrival['approachEdge']>;

type RecruitmentOptions = {
  map: WorldMap;
  tiles: TileReader;
  registry: WorldBattleRegistry;
  routes: BattleRouteIndex;
  adventurers: AdventurerSimulation;
  goblins: GoblinSimulation;
  /** The current world simulation step, stamped on every arrival. */
  worldStep: () => number;
  /** How far (in tiles) an NPC notices battles; the route index's default when omitted. */
  noticeRadius?: (id: string) => number;
  /** False for an NPC in no condition to answer a battle (wounded, exhausted). */
  canRespond?: (id: string) => boolean;
  /** Seed for a new battle's hit rolls; undefined means every attack hits. */
  battleRng?: (tile: Point) => number | undefined;
  /** Battle stats for an actor; archetype stats when omitted. */
  profileFor?: (id: string, kind: BattleArrival['kind']) => CombatProfile;
};

/**
 * Decides which NPCs enter which battle: NPC-versus-NPC contacts start
 * battles, NPCs on a battle tile join it, and free NPCs nearby walk to it.
 * The registry records commitments; the simulations only move the NPCs.
 */
export function createNpcBattleRecruitment(options: RecruitmentOptions) {
  const { registry, routes, adventurers, goblins } = options;
  const npcs = { adventurer: adventurers, goblin: goblins };
  const isCommitted = (actorId: string) => registry.membership(actorId) !== undefined;

  const arrivalFor = (id: string, kind: BattleArrival['kind']): BattleArrival => ({
    id,
    kind,
    approachEdge: APPROACH_EDGE[kind],
    arrivalStep: options.worldStep()
  });
  /** Queues an NPC already standing on a battle's tile and holds it there. */
  const enlist = (battleId: BattleId, id: string, kind: NpcKind) => {
    if (registry.queue(battleId, arrivalFor(id, kind))) npcs[kind].holdForBattle(id);
  };
  const beginNpcBattle = (tile: Point, adventurerId: string, goblinId: string) => {
    if (registry.at(tile) || isCommitted(adventurerId) || isCommitted(goblinId)) return;
    const battle = createBattle(
      [
        createCombatant(
          adventurerId,
          'player',
          { col: 2, row: 4 },
          'adventurer',
          options.profileFor?.(adventurerId, 'adventurer')
        ),
        createCombatant(
          goblinId,
          'goblin',
          { col: 6, row: 4 },
          'goblin',
          options.profileFor?.(goblinId, 'goblin')
        )
      ],
      captureBattleScene(options.tiles, options.map, tile),
      options.battleRng?.(tile)
    );
    registry.create(tile, battle);
    adventurers.holdForBattle(adventurerId);
    goblins.holdForBattle(goblinId);
  };

  /** Enlists free NPCs standing on battle tiles, then starts battles where adventurers meet goblins. */
  const resolveContacts = () => {
    // Arriving alone at an occupied battle tile is still a reinforcement.
    // Queueing never creates a battle, so with none active there is nothing to join.
    if (registry.count())
      for (const kind of NPC_KINDS)
        npcs[kind].forEachActor((id, tile) => {
          if (isCommitted(id)) return;
          const battle = registry.at(tile);
          if (battle && !registry.hasFled(battle.id, id)) enlist(battle.id, id, kind);
        });
    for (const contact of findTileContacts(adventurers, goblins, isCommitted)) {
      const [leadAdventurer, ...otherAdventurers] = contact.adventurers;
      const [leadGoblin, ...otherGoblins] = contact.goblins;
      beginNpcBattle(contact.tile, leadAdventurer!, leadGoblin!);
      const battle = registry.at(contact.tile);
      if (!battle) continue;
      for (const id of otherAdventurers) enlist(battle.id, id, 'adventurer');
      for (const id of otherGoblins) enlist(battle.id, id, 'goblin');
    }
  };

  /** Sends free NPCs near a battle walking toward it. Never creates or removes a battle. */
  const assignResponders = () => {
    if (options.map.disableBattleResponses || !registry.count()) return;
    const battles = registry.all();
    for (const kind of NPC_KINDS)
      npcs[kind].forEachActor((id, tile) => {
        if (isCommitted(id) || options.canRespond?.(id) === false) return;
        const radius = options.noticeRadius?.(id);
        const response = routes.nearestResponse(
          tile,
          battles,
          radius === undefined ? undefined : radius ** 2
        );
        if (!response || registry.hasFled(response.battle.id, id)) return;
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
    const worldStep = options.worldStep();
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

  /** Advances route fields and dispatches responders, after battles may have changed. */
  const refreshResponders = () => {
    routes.advance(registry.all());
    assignResponders();
  };

  return { arrivalFor, resolveContacts, refreshResponders, collectResponses };
}
