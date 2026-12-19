import type { InventoryService } from './inventory/store';
import type { ItemId } from './inventory/types';
import {
  advanceSearch,
  noInteraction,
  openTileActions,
  startSearch,
  takeFoundStack,
  type InteractionState,
  type RandomSource
} from './interactions';
import { advanceMovement, stopMovement, TILES_PER_SECOND, type Movement } from './movement';
import type { SearchKnowledge } from './searchKnowledge';
import type { ActorStatsService } from './stats/actorStats';
import { ITEM_EFFECTS } from './stats/itemEffects';
import { searchPractice } from './stats/skills';
import { SATIETY_MAX } from './stats/vitals';
import type { Point, TileReader } from './types';
import { samePoint } from './worldCoordinates';

const unavailable = { ok: false as const, error: 'unavailable' as const };

type ExplorationActionOptions = {
  movement: Movement;
  tiles: TileReader;
  inventories: InventoryService;
  searchKnowledge: SearchKnowledge;
  stats: ActorStatsService;
  random: RandomSource;
  /** False while a battle or its result is on screen. */
  isExploring: () => boolean;
};

/**
 * The player's own actions on the map besides walking: the tile menu, searching
 * the ground, and the inventory session. Methods report whether anything
 * changed; the caller decides when to publish.
 */
export function createExplorationActions(options: ExplorationActionOptions) {
  const { movement, inventories, searchKnowledge, isExploring } = options;
  let interaction: InteractionState = noInteraction();
  /** The inventory dialog is open and the player must not start a new route. */
  let inventoryPause = false;
  let inventorySessionOpen = false;
  /** Tiles that already gave Searching XP: repeating a search teaches nothing. */
  const practisedTiles = new Set<string>();

  const closeInventory = () => {
    inventoryPause = false;
    inventorySessionOpen = false;
  };
  /** Closes the menu, search and inventory, as when a battle takes over the screen. */
  const reset = () => {
    closeInventory();
    interaction = noInteraction();
  };
  /** Whether a tap may plan a new route. */
  const acceptsRoutes = () => isExploring() && !inventoryPause && interaction.kind === 'none';

  /**
   * Handles a tap on `tile` before routing. Tapping the player's own idle tile
   * opens the tile menu; tapping elsewhere closes an open menu.
   * Returns 'menu' when the tap was consumed, 'route' when it should plan a route.
   */
  const tapTile = (tile: Point): 'menu' | 'route' => {
    if (interaction.kind === 'menu' && !samePoint(tile, movement.tile)) {
      interaction = noInteraction();
      return 'route';
    }
    if (
      isExploring() &&
      interaction.kind === 'none' &&
      !movement.route.length &&
      samePoint(tile, movement.tile)
    ) {
      interaction = openTileActions(tile, Boolean(options.tiles.getTile(tile)?.walkable));
      return 'menu';
    }
    return 'route';
  };

  /** One simulation step of an ongoing search. */
  const advanceSearchStep = (dt: number) => {
    if (interaction.kind !== 'searching') return;
    const tile = interaction.tile;
    interaction = advanceSearch(
      interaction,
      dt,
      inventories.groundAt(tile),
      options.random,
      options.stats.findChance('player')
    );
    if (interaction.kind !== 'results') return;
    searchKnowledge.completeSearch(tile, interaction.foundAny);
    const key = `${tile.col},${tile.row}`;
    const xp = searchPractice(!practisedTiles.has(key), interaction.foundAny);
    practisedTiles.add(key);
    const levelUp = options.stats.practice('player', 'searching', xp);
    if (levelUp) interaction = { ...interaction, searchingLevelUp: levelUp.level };
  };

  /** Inventory never strands the player between tiles: finish the current edge, then stop. */
  const settleInventoryPause = () => {
    if (!inventoryPause || !movement.route.length) return;
    advanceMovement(movement, 1 / TILES_PER_SECOND);
    stopMovement(movement);
  };

  const openInventory = () => {
    if (!isExploring() || interaction.kind !== 'none') return false;
    inventoryPause = true;
    inventorySessionOpen = true;
    if (!movement.route.length) movement.destination = null;
    return true;
  };
  const dropItem = (id: ItemId, quantity: number) => {
    if (!isExploring() || !inventorySessionOpen || movement.route.length) return unavailable;
    const result = inventories.drop('player', movement.tile, id, quantity);
    if (result.ok) searchKnowledge.markTile(movement.tile);
    return result;
  };
  /** Consumes one bandage or ration from the open inventory. */
  const useItem = (id: ItemId) => {
    if (!isExploring() || !inventorySessionOpen || movement.route.length) return unavailable;
    const effect = ITEM_EFFECTS[id];
    if (!effect) return { ok: false as const, error: 'unusable' as const };
    const inventory = inventories.inventory('player');
    const vitals = options.stats.vitals('player');
    if (!inventory || !vitals) return unavailable;
    if (!inventory.count(id)) return { ok: false as const, error: 'missing-item' as const };
    const maxHp = options.stats.snapshot('player')!.derived.maxHp;
    const helps =
      (effect.heal !== undefined && vitals.hp < maxHp) ||
      (effect.satiety !== undefined && vitals.satiety < SATIETY_MAX);
    if (!helps) return { ok: false as const, error: 'no-effect' as const };
    const result = inventory.remove(id, 1);
    if (!result.ok) return result;
    if (effect.heal) options.stats.heal('player', effect.heal);
    if (effect.satiety) options.stats.eat('player', effect.satiety);
    return result;
  };
  const beginSearch = () => {
    if (!isExploring() || inventorySessionOpen || interaction.kind === 'searching') return false;
    interaction = startSearch(interaction, options.stats.searchSeconds('player'));
    if (interaction.kind !== 'searching') return false;
    stopMovement(movement);
    return true;
  };
  /** Closes the menu or results. A search in progress cannot be dismissed. */
  const dismiss = () => {
    if (interaction.kind === 'searching') return false;
    interaction = noInteraction();
    return true;
  };
  const takeFoundItem = (id: ItemId, quantity: number) => {
    if (!isExploring() || interaction.kind !== 'results') return unavailable;
    const found = interaction.found.find((stack) => stack.id === id)?.quantity ?? 0;
    if (quantity > found) return { ok: false as const, error: 'missing-item' as const };
    const result = inventories.takeGround('player', interaction.tile, id, quantity);
    if (result.ok) interaction = takeFoundStack(interaction, id, quantity);
    return result;
  };

  return {
    /** Live state for renderers; callers must not mutate it. */
    state: (): Readonly<InteractionState> => interaction,
    isSearching: () => interaction.kind === 'searching',
    acceptsRoutes,
    reset,
    tapTile,
    advanceSearchStep,
    settleInventoryPause,
    openInventory,
    closeInventory,
    dropItem,
    useItem,
    beginSearch,
    dismiss,
    takeFoundItem
  };
}
