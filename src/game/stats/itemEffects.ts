import type { ItemId } from '../inventory/types';
import { BANDAGE_HEAL, RATION_SATIETY } from './vitals';

export type ItemEffect = { verb: 'Use' | 'Eat'; heal?: number; satiety?: number };

/** Items an actor can consume, and what one unit does. */
export const ITEM_EFFECTS: Partial<Record<ItemId, ItemEffect>> = {
  bandage: { verb: 'Use', heal: BANDAGE_HEAL },
  ration: { verb: 'Eat', satiety: RATION_SATIETY }
};
