import type { ItemStack } from './types';

export type Loadout = { capacityGrams: number; stacks: readonly ItemStack[] };

/** What each kind of world actor carries when the world starts. */
export const STARTING_LOADOUTS = {
  player: {
    capacityGrams: 30000,
    stacks: [
      { id: 'ration', quantity: 4 },
      { id: 'bandage', quantity: 3 },
      { id: 'rope', quantity: 1 }
    ]
  },
  adventurer: {
    capacityGrams: 25000,
    stacks: [
      { id: 'ration', quantity: 3 },
      { id: 'bandage', quantity: 2 },
      { id: 'rope', quantity: 1 }
    ]
  },
  goblin: {
    capacityGrams: 15000,
    stacks: [
      { id: 'ration', quantity: 1 },
      { id: 'stone', quantity: 3 }
    ]
  }
} as const satisfies Record<'player' | 'adventurer' | 'goblin', Loadout>;
