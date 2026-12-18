import { bench, describe } from 'vitest';
import { createGameController } from './gameController';
import { createTileStore } from './tileStore';
import { createWorld } from './worldGeneration';

// Run with `pnpm exec vitest bench --run`. Each iteration is one second of
// play-time simulation (60 fixed ticks) on the full generated world; the
// one-time goblin/terrain warm-up runs during setup, outside the samples.
describe('world simulation', () => {
  const map = createWorld();
  const tiles = createTileStore(map);
  const controller = createGameController(map, tiles);
  controller.tick(1);

  bench(
    '60 exploration ticks',
    () => {
      for (let frame = 0; frame < 60; frame++) {
        controller.tick(1 / 60);
        controller.getSnapshot();
      }
    },
    { iterations: 20, warmupIterations: 2 }
  );
});
