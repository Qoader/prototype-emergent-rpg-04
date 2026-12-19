import { describe, expect, it } from 'vitest';
import { createGameController } from './gameController';
import { createBattleFixture } from './e2eBattleFixture';
import type { WorldMap } from './types';

const grass = (width: number, height: number) =>
  Array.from({ length: width * height }, (_, i) => ({
    col: i % width,
    row: Math.floor(i / width),
    kind: 'grass' as const,
    walkable: true
  }));
/** Three goblins: one on the spawn tile, two adjacent to it. */
const nestMap = (): WorldMap => ({
  width: 8,
  height: 8,
  spawn: { col: 1, row: 1 },
  statVariation: false,
  combatRolls: false,
  tiles: grass(8, 8),
  goblinNests: [
    {
      id: 'n',
      col: 1,
      row: 1,
      spawnTiles: [
        { col: 1, row: 1 },
        { col: 2, row: 1 },
        { col: 1, row: 2 }
      ]
    }
  ]
});

describe('persistent entity stats', () => {
  it('carries the player’s wounds from one battle into the next', () => {
    const c = createGameController(nestMap());
    c.tick(1 / 60);
    const battle = c.battle!;
    battle.combatants.player.position = { col: 4, row: 3 };
    battle.combatants.player.hp = 5;
    battle.combatants['goblin-n-0']!.position = { col: 5, row: 3 };
    battle.combatants['goblin-n-0']!.hp = 4;
    c.dispatchBattle({ kind: 'attack', actorId: 'player', targetId: 'goblin-n-0' });
    expect(c.mode).toBe('result');
    expect(c.statsFor('player')!.vitals.hp).toBe(5);
    c.continueFromResult();
    c.startBattleForTest('goblin-n-1');
    expect(c.battle!.combatants.player).toMatchObject({ hp: 5, maxHp: 12 });
  });

  it('restores the player fully after a defeat and respawn', () => {
    const c = createGameController(createBattleFixture(true, false));
    c.movement.tile = { col: 4, row: 4 };
    c.movement.position = { x: 4.5, y: 4.5 };
    c.startBattleForTest('goblin-fixture-nest-0');
    const battle = c.battle!;
    battle.combatants.player.position = { col: 4, row: 3 };
    battle.combatants['goblin-fixture-nest-0']!.position = { col: 5, row: 3 };
    battle.combatants.player.hp = 3;
    c.dispatchBattle({ kind: 'end-turn', actorId: 'player' });
    c.tick(0.9);
    expect(c.battle?.outcome).toBe('defeat');
    expect(c.statsFor('player')!.vitals.hp).toBe(12);
  });

  it('heals with a bandage from the inventory and by resting in a settlement', () => {
    const fixture = createBattleFixture(false, false);
    fixture.goblinNests = [];
    const c = createGameController(fixture);
    c.stats.applyBattleResult({ id: 'player', hp: 4, stamina: 20 });
    c.openInventory();
    expect(c.useItem('bandage')).toMatchObject({ ok: true });
    expect(c.getSnapshot().player.vitals.hp).toBe(8);
    expect(c.inventory().stacks.find((s) => s.id === 'bandage')?.quantity).toBe(2);
    c.closeInventory();
    // The spawn tile lies inside the fixture settlement: idling there is rest.
    for (let i = 0; i < 20 * 60; i++) c.tick(1 / 60);
    expect(c.getSnapshot().player.vitals.hp).toBe(10);
  });

  it('keeps a wounded NPC from answering a nearby battle', () => {
    const c = createGameController(nestMap());
    c.stats.applyBattleResult({ id: 'goblin-n-1', hp: 1, stamina: 16 });
    c.tick(1 / 60);
    c.dispatchBattle({ kind: 'end-turn', actorId: 'player' });
    expect(c.battle?.combatants['goblin-n-2']).toBeDefined();
    expect(c.battle?.combatants['goblin-n-1']).toBeUndefined();
    expect(c.battles.membership('goblin-n-1')).toBeUndefined();
  });
});
