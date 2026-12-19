import { describe, expect, it } from 'vitest';
import { createBattle } from './battle/engine';
import { battlePlayerOptions, leadEnemy } from './battlePlayerOptions';

describe('battle player options', () => {
  it('offers reachable tiles but no attack when the goblin is out of reach', () => {
    const battle = createBattle('goblin');
    const options = battlePlayerOptions(battle, false);
    expect(options.canAct).toBe(true);
    expect(options.movementTargets.length).toBeGreaterThan(0);
    expect(options.movementTargetKeys.has('3,4')).toBe(true);
    expect(options.movementTargetKeys.has('2,4')).toBe(false);
    expect(options.attackTargets).toEqual([]);
  });

  it('offers an adjacent goblin as an attack target', () => {
    const battle = createBattle('goblin');
    battle.combatants.goblin!.position = { col: 3, row: 4 };
    const options = battlePlayerOptions(battle, false);
    expect(options.attackTargets).toEqual([{ col: 3, row: 4 }]);
    expect(options.attackTargetKeys.has('3,4')).toBe(true);
  });

  it('offers nothing while busy, on the enemy turn, or after the battle', () => {
    const busy = battlePlayerOptions(createBattle('goblin'), true);
    expect(busy).toMatchObject({ canAct: false, movementTargets: [], attackTargets: [] });
    // Reachable cells still drive the move-cost hints while waiting.
    expect(busy.reachableCells.size).toBeGreaterThan(1);
    const enemyTurn = createBattle('goblin');
    enemyTurn.activeId = 'goblin';
    expect(battlePlayerOptions(enemyTurn, false).canAct).toBe(false);
    const finished = createBattle('goblin');
    finished.outcome = 'victory';
    expect(battlePlayerOptions(finished, false).canAct).toBe(false);
    expect(battlePlayerOptions(null, false).canAct).toBe(false);
  });

  it('picks the first living goblin as the lead enemy', () => {
    const battle = createBattle('goblin');
    expect(leadEnemy(battle)?.id).toBe('goblin');
    battle.combatants.goblin!.hp = 0;
    expect(leadEnemy(battle)).toBeUndefined();
  });
});
