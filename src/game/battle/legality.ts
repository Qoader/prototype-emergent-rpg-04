import { distance } from './grid';
import type { BattleState } from './types';
import { inFight, onEdge } from './presence';
export function canAttack(
  state: Pick<BattleState, 'combatants' | 'activeId' | 'outcome'>,
  actorId: string,
  targetId: string
): boolean {
  const actor = state.combatants[actorId];
  const target = state.combatants[targetId];
  return Boolean(
    !state.outcome &&
    state.activeId === actorId &&
    actor &&
    target &&
    inFight(actor) &&
    inFight(target) &&
    actor.ap >= 1 &&
    actor.side !== target.side &&
    distance(actor.position, target.position) === 1
  );
}

/** The active combatant may leave the battle from any edge cell. */
export function canFlee(
  state: Pick<BattleState, 'combatants' | 'activeId' | 'outcome' | 'width' | 'height'>,
  actorId: string
): boolean {
  const actor = state.combatants[actorId];
  return Boolean(
    !state.outcome &&
    state.activeId === actorId &&
    actor &&
    inFight(actor) &&
    onEdge(state, actor.position)
  );
}
