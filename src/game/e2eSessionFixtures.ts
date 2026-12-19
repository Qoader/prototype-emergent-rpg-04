import type { GameController } from './gameController';
import type { RandomSource } from './interactions';
import { tileAt } from './map';
import type { Point, WorldMap } from './types';
import { createWorld } from './worldGeneration';
import { createBattleFixture, createReinforcementBattleFixture } from './e2eBattleFixture';

/** A deterministic browser scenario for end-to-end tests, selected by query flags. */
export type BrowserFixture = {
  map: WorldMap;
  controllerOptions: { random?: RandomSource };
  /** Stages the scenario on a fresh controller; returns its cleanup. */
  attach: (controller: GameController) => () => void;
};
type FixtureWindow = typeof globalThis & {
  __advanceSearchFixture?: () => void;
  __startBattleStabilityEncounter?: (index: number) => void;
  __startFixtureEncounter?: (index: number) => void;
};
const STABILITY_SEED = 7331;

/** Starts a player battle with the goblin placed in reach and the player able to act twice. */
function startCloseBattle(controller: GameController, goblinId: string) {
  controller.startBattleForTest(goblinId);
  const goblin = controller.battle?.combatants[goblinId];
  if (goblin) goblin.position = { col: 5, row: 4 };
  if (controller.battle) controller.battle.combatants.player.ap = 2;
}

/** Moves the stability fixture's first nest so one goblin starts on the player. */
function withGoblinAtSpawn(map: WorldMap) {
  const nest = map.goblinNests?.[0];
  if (!nest) return;
  const spawn = { ...map.spawn };
  // The other two goblins go to the first two far, walkable tiles in row-major
  // order. Stop as soon as they are found: `tileAt` generates and caches every
  // tile it visits, so scanning the whole 2048² world crashes the page.
  const candidates: Point[] = [];
  for (let row = 0; row < map.height && candidates.length < 2; row++)
    for (let col = 0; col < map.width && candidates.length < 2; col++)
      if (
        Math.abs(col - spawn.col) + Math.abs(row - spawn.row) > 8 &&
        tileAt(map, { col, row })?.walkable
      )
        candidates.push({ col, row });
  map.goblinNests = [
    { ...nest, spawnTiles: [spawn, candidates[0] ?? spawn, candidates[1] ?? spawn] },
    ...map.goblinNests!.slice(1)
  ];
}

/** Starts the reinforcement battle with its goblin within one move of the player. */
function startReinforcementBattle(controller: GameController) {
  controller.startBattleForTest('goblin-reinforcement-battle-0');
  const primary = controller.battle?.combatants['goblin-reinforcement-battle-0'];
  if (primary) primary.position = { col: 5, row: 4 };
}

export function browserFixtureFromQuery(search: string): BrowserFixture | undefined {
  const has = (flag: string) => search.includes(flag);
  const stability = has('battle-stability');
  const reinforcement = has('battle-fixture-reinforcement');
  const solo = has('battle-fixture-solo');
  const defeat = has('battle-fixture-defeat');
  const battle = has('battle-fixture');
  const inventory = has('inventory-fixture');
  const searching = has('search-fixture');
  if (!stability && !battle && !inventory && !searching) return undefined;

  const map = reinforcement
    ? createReinforcementBattleFixture()
    : inventory || searching
      ? createBattleFixture(false, false)
      : battle
        ? createBattleFixture(!solo && !defeat, !defeat)
        : createWorld(STABILITY_SEED);
  // Exploration fixtures deliberately have no roaming actors: they prove
  // exploration UI without an encounter race before the first interaction.
  if (inventory || searching) map.goblinNests = [];
  // Browser scenarios assert exact HP and turn counts: no per-NPC stat variation
  // and no skill progression.
  map.statVariation = false;
  map.skillProgression = false;
  map.combatRolls = false;
  if (stability) withGoblinAtSpawn(map);
  const stabilityGoblin = (index: number) => `goblin-${map.goblinNests?.[0]?.id}-${index}`;

  return {
    map,
    controllerOptions: searching ? { random: () => 0 } : {},
    attach(controller) {
      const fixtureWindow = window as FixtureWindow;
      if (searching) fixtureWindow.__advanceSearchFixture = () => controller.tick(5);
      // The fixture settlement's adventurer spawns on the encounter tile, and
      // any NPC on a battle's tile joins it. Player-versus-goblin scenarios
      // remove it before the first tick so the battle starts as designed.
      if (battle && !reinforcement && !defeat) {
        for (const { id } of controller.adventurers.snapshots()) controller.adventurers.remove(id);
        // Goblins roam 16 tiles, farther than this map is wide, so a solo
        // battle's reserve goblins would wander onto its tile and join it.
        // Keep them off the map; a battle only needs their id.
        if (solo)
          for (const { id } of controller.goblins.snapshots())
            if (id !== 'goblin-fixture-nest-0') controller.goblins.remove(id);
        // NPCs freeze from a battle's end until Continue, so a follow-up
        // encounter never happens on its own: tests start it explicitly.
        // HP persists between battles; scripted follow-ups start the player
        // fully healed so each encounter plays out like the first.
        fixtureWindow.__startFixtureEncounter = (index) => {
          controller.stats.restoreFull('player');
          controller.startBattleForTest(`goblin-fixture-nest-${index}`);
        };
      }
      if (reinforcement) startReinforcementBattle(controller);
      if (stability && map.goblinNests?.[0]) {
        startCloseBattle(controller, stabilityGoblin(0));
        fixtureWindow.__startBattleStabilityEncounter = (index) =>
          startCloseBattle(controller, stabilityGoblin(index));
      }
      if (defeat) {
        controller.movement.tile = { col: 4, row: 4 };
        controller.movement.position = { x: 4.5, y: 4.5 };
        controller.movement.route = [];
        controller.movement.destination = null;
        controller.startBattleForTest('goblin-fixture-nest-0');
      }
      return () => {
        delete fixtureWindow.__startBattleStabilityEncounter;
        delete fixtureWindow.__advanceSearchFixture;
        delete fixtureWindow.__startFixtureEncounter;
      };
    }
  };
}
