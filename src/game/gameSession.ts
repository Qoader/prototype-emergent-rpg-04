import { createGameController, type GameController } from './gameController';
import { createTileStore, type TileStore } from './tileStore';
import type { WorldMap } from './types';
import { createWorld } from './worldGeneration';
import { browserFixtureFromQuery } from './e2eSessionFixtures';

export type GameSession = {
  map: WorldMap;
  tileStore: TileStore;
  controller: GameController;
  dispose: () => void;
};

/** Builds the world and its controller, or an end-to-end fixture when the query names one. */
export function createGameSession(search: string): GameSession {
  const fixture = browserFixtureFromQuery(search);
  const map = fixture?.map ?? createWorld();
  const tileStore = createTileStore(map);
  const controller = createGameController(map, tileStore, fixture?.controllerOptions);
  const dispose = fixture?.attach(controller) ?? (() => {});
  return { map, tileStore, controller, dispose };
}
