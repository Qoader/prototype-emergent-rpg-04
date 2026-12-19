import { describe, expect, it } from 'vitest';
import { createBattle } from './battle/engine';
import { createCombatant } from './battle/rules';
import { battleTitle, combatantName, turnLabel } from './battleScreenText';

describe('battle screen text', () => {
  it('names the turn holder or the outcome', () => {
    const battle = createBattle('goblin');
    expect(turnLabel(battle)).toBe('Your turn');
    battle.activeId = 'goblin';
    expect(turnLabel(battle)).toBe('Goblin turn');
    battle.combatants.ally = createCombatant('ally', 'player', { col: 1, row: 1 }, 'adventurer');
    battle.activeId = 'ally';
    expect(turnLabel(battle)).toBe('Adventurer turn');
    battle.outcome = 'defeat';
    expect(turnLabel(battle)).toBe('You defeat.');
  });

  it('titles the screen by outcome and names roster entries', () => {
    expect(battleTitle(null)).toBe('Battle');
    expect(battleTitle('victory')).toBe('Victory');
    expect(combatantName('player')).toBe('You');
    expect(combatantName('adventurer')).toBe('Adventurer');
  });
});
