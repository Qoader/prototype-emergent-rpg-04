import type { Point } from '../types';
import type { BattleCombatant, BattleState } from './types';

/** Still on the battlefield: alive and not fled. */
export const inFight = (c: Pick<BattleCombatant, 'hp' | 'fled'>) => c.hp > 0 && !c.fled;

/** Cells on the battlefield's border, from which a combatant may flee. */
export const onEdge = (state: Pick<BattleState, 'width' | 'height'>, p: Point) =>
  p.col === 0 || p.row === 0 || p.col === state.width - 1 || p.row === state.height - 1;
