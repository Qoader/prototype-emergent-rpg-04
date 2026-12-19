import type { ItemStack } from './types';

export type Loadout = { stacks: readonly ItemStack[] };

/** What each kind of world actor carries when the world starts. Capacity comes from might. */
export const STARTING_LOADOUTS = {
  player: {
    stacks: [
      { id: 'ration', quantity: 4 },
      { id: 'bandage', quantity: 3 },
      { id: 'rope', quantity: 1 }
    ]
  },
  adventurer: {
    stacks: [
      { id: 'ration', quantity: 3 },
      { id: 'bandage', quantity: 2 },
      { id: 'rope', quantity: 1 }
    ]
  },
  goblin: {
    stacks: [
      { id: 'ration', quantity: 1 },
      { id: 'stone', quantity: 3 }
    ]
  }
} as const satisfies Record<'player' | 'adventurer' | 'goblin', Loadout>;
