import type { BattleCombatant } from './battle/types';
import type { AdventurerSimulation } from './adventurers';
import type { GoblinSimulation } from './goblins';
import type { InventoryService } from './inventory/store';
import { deterministicLoot } from './inventory/loot';
import type { SearchKnowledge } from './searchKnowledge';
import type { ActorStatsService } from './stats/actorStats';
import type { BattleRouteIndex } from './battleRoutes';
import type { WorldBattle, WorldBattleRegistry } from './worldBattles';

type AftermathOptions = {
  seed: number;
  registry: WorldBattleRegistry;
  routes: BattleRouteIndex;
  inventories: InventoryService;
  searchKnowledge: SearchKnowledge;
  adventurers: AdventurerSimulation;
  goblins: GoblinSimulation;
  stats?: ActorStatsService;
};

/** World consequences of combat: deaths leave loot and vacate the world; finished battles release everyone. */
export function createBattleAftermath({
  seed,
  registry,
  routes,
  inventories,
  searchKnowledge,
  adventurers,
  goblins,
  stats
}: AftermathOptions) {
  const lootedDeaths = new Set<string>();
  const dropDeathLoot = (battle: WorldBattle, actorId: string) => {
    const token = `${battle.id}:${actorId}`;
    if (lootedDeaths.has(token)) return;
    lootedDeaths.add(token);
    const inventory = inventories.inventory(actorId);
    if (!inventory) return;
    for (const stack of deterministicLoot(seed, battle.id, actorId, inventory.snapshot().stacks))
      inventories.drop(actorId, battle.tile, stack.id, stack.quantity);
  };
  /** A fallen NPC drops its loot and leaves the world. The player only respawns. */
  const retireFallen = (
    battle: WorldBattle,
    actorId: string,
    kind: BattleCombatant['kind'] | undefined
  ) => {
    if (kind === 'player') return;
    dropDeathLoot(battle, actorId);
    inventories.unregister(actorId);
    stats?.remove(actorId);
    if (kind === 'goblin') goblins.remove(actorId);
    else if (kind === 'adventurer') adventurers.remove(actorId);
  };
  /** Removes a finished battle from the world and frees its participants. */
  const dissolve = (battle: WorldBattle) => {
    const actorIds = [
      ...Object.keys(battle.battle.combatants),
      ...battle.arrivals.map((arrival) => arrival.id)
    ];
    for (const combatant of Object.values(battle.battle.combatants))
      if (combatant.hp <= 0) retireFallen(battle, combatant.id, combatant.kind);
      else stats?.applyBattleResult(combatant);
    // Completion is the only battle event that converts remembered knowledge into a cue.
    searchKnowledge.finishBattle(battle.id, battle.tile);
    registry.remove(battle.id);
    routes.forget(battle.id);
    if (registry.count() === 0) {
      adventurers.clearBattleResponses();
      goblins.clearBattleResponses();
    } else
      for (const id of actorIds) {
        adventurers.releaseBattle(id);
        goblins.releaseBattle(id);
      }
  };
  return { retireFallen, dissolve };
}
