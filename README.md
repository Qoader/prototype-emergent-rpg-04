# Emergent RPG

Mobile-first 2D RPG movement prototype built with Svelte, PixiJS, Vite, and TypeScript.

## Development

Requires Node 24 and pnpm 11.

```bash
pnpm install
pnpm dev
```

Quality checks:

```bash
pnpm check
pnpm lint
pnpm test:unit
pnpm build
pnpm test:e2e
```

The map is procedural but seeded, so movement and pathfinding are deterministic. Click or tap a tile to route the player; blocked destinations resolve to the nearest reachable tile. The workflow on `main` runs static checks, unit tests, and the production build before publishing `dist/` to `gh-pages`. E2E tests remain available locally with `pnpm test:e2e`; in repository Settings → Pages, select the `gh-pages` branch and root directory as the source.

## Module ownership

World and rules (no Pixi or browser APIs):

- `src/game/map.ts` owns deterministic world authoring and terrain rules.
- `src/game/tileStore.ts` exposes read-only tile access and owns procedural cache eviction.
- `src/game/pathfinding.ts` owns bounded route planning; callers receive the destination and the route as one result.
- `src/game/battle/` owns renderer-independent tactical rules, grid search, and deterministic goblin decisions.
- `src/game/encounters.ts` finds contacts: the player meeting a goblin, and adventurers meeting goblins.
- `src/game/worldBattles.ts` is the only owner of which actor is committed to which battle.
- `src/game/battleRoutes.ts` expands route fields around battles and picks the battle a free NPC should respond to.
- `src/game/battleAftermath.ts` applies deaths (loot, inventory, removal) and dissolves finished battles.
- `src/game/battlePlayback.ts` replays a committed battle move visually; `src/game/battleScene.ts` captures a battle's backdrop.
- `src/game/checkpoints.ts` owns settlement-entry respawn checkpoints; `src/game/inventory/` owns items, stacks, ground drops, loot, and starting loadouts.
- `src/game/camera.ts` and `src/game/location.ts` contain pure camera and world-location queries.

Orchestration:

- `src/game/gameController.ts` coordinates one session: exploration input, the fixed-step world simulation, the watched battle's pacing and turn boundaries, and the commands the UI may issue. It wires the modules above rather than reimplementing them. `src/game/snapshotPublisher.ts` publishes only changed snapshots to Svelte.
- `src/game/gameSession.ts` builds the world, tile store, and controller; `src/game/e2eSessionFixtures.ts` swaps in deterministic browser fixtures selected by query flags.

Rendering (Pixi):

- `src/game/gameRuntime.ts` owns the map application's lifecycle, frame loop, and input wiring. Scene layers draw themselves: `worldChunkRendering.ts` (terrain streaming), `worldCharacterRendering.ts` (NPC sprites and animation), `worldBattleRendering.ts` (battles on the map), `searchCueRendering.ts`, and `explorationOverlays.ts` (destination marker, search progress). `locationAnnouncer.ts` and `perfOverlay.ts` handle the place-name toast and the `?perf` HUD.
- `src/game/battleRuntime.ts` and `src/game/battleRendering.ts` own the tactical battle view.
- `src/game/tileIllustration.ts` and `src/game/playerSprite.ts` own Pixi drawing primitives.
- `GameCanvas.svelte` composes the session, the runtime, and the dialogs. Pixi listeners, tickers, and asynchronous initialization are disposed together. Svelte components only render snapshots and dispatch commands.

Keep new gameplay rules in `src/game`, and pass narrow capabilities such as `TileReader` instead of the complete mutable world container. Preserve the ordered world-generation stages and seed/version constants when changing map authoring.
