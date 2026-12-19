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
- `src/game/goblins.ts` and `src/game/adventurers.ts` own each NPC kind's movement and decisions. `src/game/npcBattleCommitment.ts` is their shared battle-facing half (walking to a battle, holding, release) and `src/game/npcRoster.ts` their shared roster reads; `src/game/seededRandom.ts` gives every consumer its own deterministic random stream.
- `src/game/encounters.ts` finds contacts: the player meeting a goblin, and adventurers meeting goblins.
- `src/game/npcBattleRecruitment.ts` decides which NPCs enter which battle: NPC contacts start battles, NPCs on a battle tile join it, and nearby free NPCs walk to it.
- `src/game/worldBattles.ts` is the only owner of which actor is committed to which battle.
- `src/game/battleRoutes.ts` expands route fields around battles and picks the battle a free NPC should respond to.
- `src/game/battleAftermath.ts` applies deaths (loot, inventory, removal) and dissolves finished battles.
- `src/game/battlePlayback.ts` replays a committed battle move visually; `src/game/battleScene.ts` captures a battle's backdrop.
- `src/game/stats/` owns every actor's attributes (`attributes.ts`), the values derived from them (`derived.ts`: attack, HP, MP, hit chance, initiative, notice radius, search, capacity, load, speed), persistent vitals (`vitals.ts`: HP, stamina, satiety), skills that level with practice (`skills.ts`: XP curve, per-level bonuses, and which battle events and searches teach what) and consumable item effects. `actorStats.ts` is the per-session service the controller wires into battles, simulations and exploration. `src/game/battle/presence.ts` decides who is still in a fight (alive and not fled).
- `src/game/checkpoints.ts` owns settlement-entry respawn checkpoints; `src/game/inventory/` owns items, stacks, ground drops, loot, and starting loadouts.
- `src/game/camera.ts` and `src/game/location.ts` contain pure camera and world-location queries.
- `src/game/tileAppearance.ts` answers how a tile looks (route joins, wall orientation, banner colours, artwork seed) without drawing it, so battle scene capture stays free of Pixi. `moduleLayering.test.ts` enforces this for the controller.

Orchestration:

- `src/game/gameController.ts` coordinates one session: the player's route and battle entry, the fixed-step world simulation, the watched battle's pacing and turn boundaries, and the commands the UI may issue. It wires the modules above rather than reimplementing them. `src/game/explorationActions.ts` owns the player's tile menu, ground search and inventory session. `src/game/snapshotPublisher.ts` publishes only changed snapshots to Svelte.
- `src/game/gameSession.ts` builds the world, tile store, and controller; `src/game/e2eSessionFixtures.ts` swaps in deterministic browser fixtures selected by query flags.

Rendering (Pixi):

- `src/game/gameRuntime.ts` owns the map application's lifecycle, frame loop, and input wiring. Scene layers draw themselves: `worldChunkRendering.ts` (terrain streaming), `worldCharacterRendering.ts` (NPC sprites and animation), `worldBattleRendering.ts` (battles on the map), `searchCueRendering.ts`, and `explorationOverlays.ts` (destination marker, search progress). `locationAnnouncer.ts` and `perfOverlay.ts` handle the place-name toast and the `?perf` HUD.
- `src/game/battleRuntime.ts` owns the tactical view's Pixi lifecycle and character animation; `src/game/battleBoardLayers.ts` draws the board beneath the characters; `src/game/battleRendering.ts` holds board and sprite geometry; `src/game/battleBoardCamera.ts` owns the board's pan offset. `src/game/battlePlayerOptions.ts` derives the moves and attacks the battle screen offers, and `src/game/battleScreenText.ts` its labels.
- `src/game/tileIllustration.ts` and `src/game/playerSprite.ts` own Pixi drawing primitives. World tiles and battle-captured tiles share one drawing path in `tileIllustration.ts`.
- `GameCanvas.svelte` composes the session, the runtime, and the dialogs. Pixi listeners, tickers, and asynchronous initialization are disposed together. Svelte components only render snapshots and dispatch commands.

Keep new gameplay rules in `src/game`, and pass narrow capabilities such as `TileReader` instead of the complete mutable world container. Preserve the ordered world-generation stages and seed/version constants when changing map authoring.
