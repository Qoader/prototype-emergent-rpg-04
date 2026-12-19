import { describe, expect, it } from 'vitest';
import { createExplorationActions } from './explorationActions';
import { createInventoryService } from './inventory/store';
import { SEARCH_DURATION_SECONDS } from './interactions';
import { createMovement } from './movement';
import { createSearchKnowledge } from './searchKnowledge';
import { createActorStatsService } from './stats/actorStats';

const setup = (exploring = true) => {
  const movement = createMovement({ col: 1, row: 1 });
  const inventories = createInventoryService();
  inventories.register('player', 10_000, [
    { id: 'ration', quantity: 2 },
    { id: 'bandage', quantity: 1 }
  ]);
  const stats = createActorStatsService({ seed: 0 });
  stats.register('player', 'player');
  const actions = createExplorationActions({
    movement,
    tiles: { width: 4, height: 4, getTile: (p) => ({ ...p, kind: 'grass', walkable: true }) },
    inventories,
    searchKnowledge: createSearchKnowledge(),
    stats,
    random: () => 0,
    isExploring: () => exploring
  });
  return { movement, inventories, actions, stats };
};

describe('exploration actions', () => {
  it('opens the tile menu on the player tile and closes it on a tap elsewhere', () => {
    const { actions } = setup();
    expect(actions.tapTile({ col: 1, row: 1 })).toBe('menu');
    expect(actions.state().kind).toBe('menu');
    expect(actions.acceptsRoutes()).toBe(false);
    expect(actions.tapTile({ col: 2, row: 1 })).toBe('route');
    expect(actions.state().kind).toBe('none');
    expect(actions.acceptsRoutes()).toBe(true);
  });

  it('blocks routes while the inventory is open and stops a walk on the next tile', () => {
    const { actions, movement } = setup();
    movement.route = [
      { col: 2, row: 1 },
      { col: 3, row: 1 }
    ];
    expect(actions.openInventory()).toBe(true);
    expect(actions.acceptsRoutes()).toBe(false);
    actions.settleInventoryPause();
    expect(movement.tile).toEqual({ col: 2, row: 1 });
    expect(movement.route).toEqual([]);
    actions.closeInventory();
    expect(actions.acceptsRoutes()).toBe(true);
  });

  it('searches the ground the player dropped items on and takes what was found', () => {
    const { actions, inventories } = setup();
    actions.openInventory();
    expect(actions.dropItem('ration', 2)).toMatchObject({ ok: true });
    actions.closeInventory();
    actions.tapTile({ col: 1, row: 1 });
    expect(actions.beginSearch()).toBe(true);
    expect(actions.dismiss()).toBe(false);
    actions.advanceSearchStep(SEARCH_DURATION_SECONDS);
    expect(actions.state()).toMatchObject({
      kind: 'results',
      found: [{ id: 'ration', quantity: 2 }]
    });
    expect(actions.takeFoundItem('ration', 3)).toMatchObject({ ok: false, error: 'missing-item' });
    expect(actions.takeFoundItem('ration', 2)).toMatchObject({ ok: true });
    expect(inventories.groundAt({ col: 1, row: 1 })).toEqual([]);
  });

  it('refuses every action outside exploration', () => {
    const { actions } = setup(false);
    expect(actions.tapTile({ col: 1, row: 1 })).toBe('route');
    expect(actions.openInventory()).toBe(false);
    expect(actions.beginSearch()).toBe(false);
    expect(actions.dropItem('ration', 1)).toMatchObject({ ok: false, error: 'unavailable' });
  });

  it('uses a bandage only when it heals, and only from the open inventory', () => {
    const { actions, inventories, stats } = setup();
    expect(actions.useItem('bandage')).toMatchObject({ ok: false, error: 'unavailable' });
    actions.openInventory();
    expect(actions.useItem('bandage')).toMatchObject({ ok: false, error: 'no-effect' });
    stats.applyBattleResult({ id: 'player', hp: 5, stamina: 20 });
    expect(actions.useItem('bandage').ok).toBe(true);
    expect(stats.vitals('player')!.hp).toBe(9);
    expect(inventories.inventory('player')!.count('bandage')).toBe(0);
    expect(actions.useItem('bandage')).toMatchObject({ ok: false, error: 'missing-item' });
    expect(actions.useItem('rope')).toMatchObject({ ok: false, error: 'unusable' });
  });

  it('practises Searching once per tile and reports a level-up in the results', () => {
    const { actions, stats, movement } = setup();
    const search = () => {
      actions.dismiss();
      actions.tapTile(movement.tile);
      expect(actions.beginSearch()).toBe(true);
      actions.advanceSearchStep(SEARCH_DURATION_SECONDS);
      return actions.state();
    };
    expect(search()).not.toHaveProperty('searchingLevelUp');
    expect(stats.snapshot('player')!.skills.searching.xp).toBe(1);
    // Searching the same tile again teaches nothing.
    search();
    expect(stats.snapshot('player')!.skills.searching.xp).toBe(1);
    stats.practice('player', 'searching', 18);
    movement.tile = { col: 2, row: 1 };
    expect(search()).toMatchObject({ kind: 'results', searchingLevelUp: 1 });
    expect(stats.skillLevel('player', 'searching')).toBe(1);
  });
});
