import { ATTACK_STAMINA, BATTLE_GRID, createCombatant } from './rules';
import type { BattleCombatant, BattleOutcome } from './types';
import { occupied, reachable } from './grid';
import type { BattleCommand, BattleEvent, BattleState, BattleTransition } from './types';
import { canAttack, canFlee } from './legality';
import { inFight } from './presence';
import { hitChance, initiativeFor } from '../stats/derived';
import { stepRandom } from '../seededRandom';
const clone = (state: BattleState): BattleState => ({
  ...state,
  combatants: Object.fromEntries(
    Object.entries(state.combatants).map(([id, c]) => [id, { ...c, position: { ...c.position } }])
  ),
  turnOrder: [...state.turnOrder],
  log: [...state.log]
});
/** Create a battle from explicit initial actors.  The legacy string form remains
 * for callers which create the player/goblin tutorial encounter. Initial actors
 * act in initiative order; ties keep the given order. Pass `rng` (a uint32
 * seed) to roll for hits; without it every attack lands. */
export const createBattle = (
  initial: string | readonly BattleCombatant[],
  scene?: BattleState['scene'],
  rng?: number
): BattleState => {
  if (typeof initial !== 'string') {
    const combatants = Object.fromEntries(
      initial.map((actor) => [actor.id, { ...actor, position: { ...actor.position } }])
    );
    const turnOrder = [...initial]
      .sort((a, b) => initiativeFor(b) - initiativeFor(a))
      .map((actor) => actor.id);
    const activeId = turnOrder[0] ?? '';
    return {
      ...BATTLE_GRID,
      combatants,
      turnOrder,
      activeId,
      turn: 1,
      outcome: null,
      phase: 'acting',
      log: activeId ? [{ kind: 'turn-start', actorId: activeId, turn: 1 }] : [],
      scene,
      ...(rng === undefined ? {} : { rng: rng >>> 0 })
    };
  }
  const goblinId = initial;
  const player = createCombatant('player', 'player', { col: 2, row: 4 });
  const goblin = createCombatant(goblinId, 'goblin', { col: 6, row: 4 });
  return {
    ...BATTLE_GRID,
    combatants: { player, [goblinId]: goblin },
    turnOrder: ['player', goblinId],
    activeId: 'player',
    turn: 1,
    outcome: null,
    phase: 'acting',
    log: [{ kind: 'turn-start', actorId: 'player', turn: 1 }],
    scene
  };
};
/** Shared turn advancement used by explicit and automatic end-turns. */
export function advanceTurn(state: BattleState, events: BattleEvent[]): void {
  let index = state.turnOrder.indexOf(state.activeId);
  for (let tries = 0; tries < state.turnOrder.length; tries += 1) {
    index = (index + 1) % state.turnOrder.length;
    if (index === 0) state.turn += 1;
    const next = state.combatants[state.turnOrder[index]!];
    if (!next || !inFight(next) || next.eligibleFromRound > state.turn) continue;
    state.activeId = next.id;
    // Being outnumbered at the start of one's turn wears on morale.
    const fighting = Object.values(state.combatants).filter(
      (c) => inFight(c) && c.eligibleFromRound <= state.turn
    );
    const allies = fighting.filter((c) => c.side === next.side).length;
    if (allies < fighting.length - allies) shakeNerve(next, NERVE_LOSS.outnumbered);
    // A winded actor spends its turn catching breath instead of attacking.
    const winded = next.stamina < ATTACK_STAMINA;
    next.ap = winded ? 0 : next.maxAp;
    if (winded) next.stamina += ATTACK_STAMINA;
    next.mp = next.maxMp;
    state.phase = 'acting';
    events.push({ kind: 'turn-start', actorId: next.id, turn: state.turn });
    return;
  }
}
/** Nerve lost to each kind of setback. */
export const NERVE_LOSS = { hit: 1, badlyHurt: 2, allyFell: 3, outnumbered: 1 } as const;
const shakeNerve = (c: BattleCombatant, amount: number) => {
  c.nerve = Math.max(0, c.nerve - amount);
};
/** A side with no combatant in the fight (dead or fled) has lost. */
export const evaluateBattleOutcome = (state: BattleState): BattleOutcome | null => {
  const allies = Object.values(state.combatants).some((c) => c.side === 'player' && inFight(c));
  const goblins = Object.values(state.combatants).some((c) => c.side === 'goblin' && inFight(c));
  return !allies ? 'defeat' : !goblins ? 'victory' : null;
};
/** Ends the battle at once when one side is gone, unless the caller defers it. */
function settleOutcome(
  state: BattleState,
  actorId: string,
  events: BattleEvent[],
  defer?: boolean
) {
  const outcome = defer ? null : evaluateBattleOutcome(state);
  state.outcome = outcome;
  if (!outcome) return;
  state.phase = 'finished';
  events.push({ kind: 'turn-ended', actorId, turn: state.turn, reason: 'battle-finished' });
  events.push({ kind: 'finished', outcome });
}
export function applyBattleCommand(
  input: BattleState,
  command: BattleCommand,
  options: { deferTurn?: boolean; deferOutcome?: boolean } = {}
): BattleTransition {
  if (input.outcome || input.phase === 'between-turns')
    return { state: input, error: 'Battle is not accepting commands', events: [] };
  if (command.actorId !== input.activeId)
    return { state: input, error: 'It is not that combatant’s turn', events: [] };
  const state = clone(input);
  const actor = state.combatants[command.actorId];
  if (!actor) return { state: input, error: 'Unknown actor', events: [] };
  const events: BattleEvent[] = [];
  if (command.kind === 'move') {
    const cells = reachable(state, actor.id);
    const node = cells.get(`${command.destination.col},${command.destination.row}`);
    if (!node || node.distance === 0)
      return { state: input, error: 'Destination is unreachable', events: [] };
    const path = [node.point];
    let cursor = node;
    while (cursor.previous) {
      cursor = cells.get(cursor.previous)!;
      path.unshift(cursor.point);
    }
    actor.position = { ...command.destination };
    actor.mp -= node.distance;
    events.push({
      kind: 'move',
      actorId: actor.id,
      from: { ...input.combatants[actor.id]!.position },
      to: { ...actor.position },
      cost: node.distance,
      path
    });
  } else if (command.kind === 'attack') {
    const target = state.combatants[command.targetId];
    if (!canAttack(state, actor.id, command.targetId))
      return { state: input, error: 'Target is not attackable', events: [] };
    actor.ap -= 1;
    actor.stamina = Math.max(0, actor.stamina - ATTACK_STAMINA);
    let hit = true;
    if (state.rng !== undefined) {
      const [next, roll] = stepRandom(state.rng);
      state.rng = next;
      const skillBonus = (actor.hitBonus ?? 0) - (target.dodgeBonus ?? 0);
      hit = roll < hitChance(actor.agility, target.agility, skillBonus);
    }
    const damage = hit ? actor.attack : 0;
    const before = target.hp;
    target.hp = Math.max(0, target.hp - damage);
    if (hit && target.hp > 0) {
      shakeNerve(target, NERVE_LOSS.hit);
      const badly = (hp: number) => hp * 3 < target.maxHp;
      if (badly(target.hp) && !badly(before)) shakeNerve(target, NERVE_LOSS.badlyHurt);
    }
    if (target.hp === 0)
      for (const ally of Object.values(state.combatants))
        if (ally.side === target.side && inFight(ally)) shakeNerve(ally, NERVE_LOSS.allyFell);
    events.push({
      kind: 'attack',
      actorId: actor.id,
      targetId: target.id,
      hit,
      damage,
      remainingHp: target.hp
    });
    if (target.hp === 0) settleOutcome(state, actor.id, events, options.deferOutcome);
  } else if (command.kind === 'flee') {
    if (!canFlee(state, actor.id))
      return { state: input, error: 'Flee only from the battlefield edge', events: [] };
    actor.fled = true;
    events.push({ kind: 'fled', actorId: actor.id });
    settleOutcome(state, actor.id, events, options.deferOutcome);
    if (!state.outcome) {
      state.phase = 'between-turns';
      events.push({ kind: 'turn-ended', actorId: actor.id, turn: state.turn, reason: 'fled' });
    }
  } else {
    state.phase = 'between-turns';
    events.push({ kind: 'turn-ended', actorId: actor.id, turn: state.turn, reason: 'manual' });
  }
  if (state.phase === 'acting' && !state.outcome && actor.ap === 0 && actor.mp === 0) {
    state.phase = 'between-turns';
    events.push({ kind: 'turn-ended', actorId: actor.id, turn: state.turn, reason: 'exhausted' });
  }
  // Keep the pure engine convenient for standalone consumers and legacy
  // tests. The world controller opts into the explicit boundary so it can
  // advance world time before selecting the next actor.
  if (state.phase === 'between-turns' && !options.deferTurn) advanceTurn(state, events);
  state.log = [...state.log, ...events].slice(-50);
  return { state, events };
}
export { occupied };
