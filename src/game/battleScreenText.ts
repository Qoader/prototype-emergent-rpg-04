import type { BattleCombatant, BattleState } from './battle/types';

const COMBATANT_NAMES: Record<BattleCombatant['kind'], string> = {
  player: 'You',
  adventurer: 'Adventurer',
  goblin: 'Goblin'
};

/** How the turn-order roster names a combatant. */
export const combatantName = (kind: BattleCombatant['kind']) => COMBATANT_NAMES[kind];

export const battleTitle = (outcome: BattleState['outcome']) =>
  outcome === 'victory'
    ? 'Victory'
    : outcome === 'defeat'
      ? 'Defeat'
      : outcome === 'escaped'
        ? 'Escaped'
        : 'Battle';

/** Whose turn it is, or how the battle ended. */
export function turnLabel(battle: Pick<BattleState, 'outcome' | 'activeId' | 'combatants'>) {
  if (battle.outcome) return `You ${battle.outcome}.`;
  if (battle.activeId === 'player') return 'Your turn';
  const kind = battle.combatants[battle.activeId]?.kind;
  return kind === 'adventurer' ? 'Adventurer turn' : 'Goblin turn';
}
