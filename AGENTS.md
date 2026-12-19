# Notes for agents

Practical tips from earlier sessions. Read `README.md` first: its "Module ownership"
section says which module owns what.

**Please add your own tips.** If something cost you time (a misleading error, a trap in
the tooling, a rule the tests depend on), add a short note to the matching section
before you finish, or start a new section. Fix or remove a tip that turns out to be
wrong or out of date. Keep each tip brief and say why it matters.

## Checks

```bash
pnpm check                 # svelte-check: the only step that type-checks
pnpm lint
pnpm test:unit             # also runs lint and a Node version check first
pnpm test:integration
pnpm build
pnpm test:e2e              # Playwright; NOT run in CI
```

- Vitest and the Vite build strip types without checking them. A type error can pass
  every test and only show up in `pnpm check`. Always run it.
- CI (`.github/workflows/deploy.yml`) runs check, lint, unit, integration and build, but
  not the e2e suite. The e2e tests drifted out of date for several commits because of
  this. Run them yourself after changing gameplay rules or `src/game/e2e*.ts`.
- Prettier is configured but not enforced: many older files are unformatted. Format the
  files you touch (`pnpm exec prettier --write <files>`). Don't reformat the whole
  repository inside an unrelated change.

## Low-memory machines

The project has been developed on a VM with about 1 GB of RAM.

- Without swap, a browser test can make the kernel kill processes, including the agent
  session itself. Check `free -m`. A 2 GB swap file at `/swapfile` (listed in
  `/etc/fstab`) made the e2e suite usable.
- Run e2e on one worker and one project: `pnpm exec playwright test --project=chromium --workers=1`.
  If nothing listens on port 4173, Playwright builds and serves the app itself
  (`webServer` in `playwright.config.ts`).
- Don't raise Node's heap limit (`--max-old-space-size`) on such a machine. It can take
  the whole VM down instead of failing one process.
- Never run Vitest with `--root /`: it crawls the whole filesystem and runs out of
  memory, which looks like the code under test being the problem. Put throwaway tests
  inside `src/` and delete them afterwards.
- Playwright's Chromium needs system libraries. If launching fails with a missing
  `.so`, run `pnpm exec playwright install-deps chromium`. Only Chromium has been
  installed on the dev VM, not Firefox or WebKit.

## Toolchain pitfalls

- The project pins Node 24 and pnpm 11. On the dev VM, Node comes from nvm and pnpm from
  `~/.local/share/pnpm`; neither is on `PATH` until you source `~/.nvm/nvm.sh`.
- nvm's default may be a newer Node (26 was), and `pnpm test:unit` then fails at once in
  `check:node`. Run `nvm install 24` once if needed, then `nvm use 24` in each shell.
- Don't run `pnpm` in a git worktree whose `node_modules` is a symlink to the main
  checkout's. pnpm rewrote `node_modules/.modules.yaml` to point at the worktree and
  then refused to run anywhere. To build or test old commits in a worktree, call the
  tools with plain Node (`node node_modules/vite/bin/vite.js build`,
  `node node_modules/@playwright/test/cli.js test`).
- If pnpm's metadata does get corrupted, `pnpm install --frozen-lockfile --offline`
  rebuilds `node_modules` from the local store without touching the lockfile.
- `pkill -f "vite preview"` does not match a server started as `vite.js preview`. Stop
  servers by PID, and confirm with `ss -ltnp | grep 4173` that the port is free before
  serving a different build.

## Gameplay rules that surprise tests

These are intended behaviour, each covered by unit or integration tests. Write
fixtures around them.

- **On-tile reinforcement:** any free NPC standing on an active battle's tile joins
  that battle. Actors stacked on the player's tile at encounter time all end up in the
  first battle.
- **NPCs freeze after a battle** until the player presses Continue. A "next goblin
  finds the player" sequence will not happen on its own.
- **Response radius:** NPCs only walk to battles within their notice radius (4 + wits:
  8 tiles at archetype values) and at most 64 steps away. Wounded (below half HP) or
  exhausted (below 30% stamina) NPCs don't respond at all.
- **Stats vary per NPC.** Generated worlds give each NPC ±1 per attribute, which moves
  its HP, notice radius, initiative and speed. Fixture maps that need exact numbers set
  `statVariation: false`; scripted battles also set `combatRolls: false` so every attack
  hits. `src/game/e2eSessionFixtures.ts` sets both for every browser scenario.
- **HP persists between battles.** A second scripted encounter starts with the player
  still wounded; `__startFixtureEncounter` restores the player first. Defeat restores
  the player fully at the checkpoint.
- **Fleeing:** a combatant on an edge cell may flee. Fled actors stay in `combatants`
  with `fled: true` (use `inFight` from `battle/presence.ts`, not `hp > 0`), are released
  at once and never re-enlisted in that battle, even standing on its tile. A player who
  escapes gets 10 world seconds in which goblins neither chase nor engage them.
- **Nerve:** an AI combatant at 0 nerve retreats instead of attacking. Killing one goblin
  costs every other goblin in the battle 3 nerve, so multi-goblin fixtures can end with
  goblins fleeing rather than dying.
- **Goblins roam 16 tiles** from their nest. On the small fixture maps, a roaming goblin
  can reach any tile, including the battle tile.
- **Every settlement spawns one adventurer at its centre.** A fixture settlement centred
  on the spawn tile puts an adventurer in the player's first battle.
- A goblin nest must have **exactly three** `spawnTiles` (the type is a 3-tuple).
- **Skills grow with practice** for every actor (`stats/skills.ts`). Every attack
  teaches the attacker Melee and the target Evasion and Toughness, so a fixture's
  HP, attack and hit chance drift once actors have fought. Toughness at level 1
  needs only 20 damage taken. Set `skillProgression: false` on a fixture map that
  needs exact numbers across battles; `e2eSessionFixtures.ts` sets it for every
  browser scenario.
- Award XP from each transition's `events`, never from `battle.log`: the log keeps
  only the last 50 entries.

## Code layout

- Goblins and adventurers share their battle API through `npcBattleCommitment.ts`. Change
  how an NPC walks to, holds for, or leaves a battle there, not in each simulation.
- Rules modules must not import Pixi at runtime, even indirectly: `moduleLayering.test.ts`
  fails if `gameController.ts` or `battleScene.ts` reaches `pixi.js`. Put shared tile
  facts in `tileAppearance.ts`, not `tileIllustration.ts`.
- NPC battle routes always come from `battleRoutes.ts`. `respondToBattleFor` takes the
  route as a required argument and does no path search of its own.

## E2E fixtures

- `pnpm exec playwright test` once failed "loses through real turns and respawns" with
  two canvases after Continue, then passed on two reruns: a timing flake under load, not
  a rules bug. Rerun it on its own before you start debugging.

- `src/game/gameSession.ts` builds the world. `src/game/e2eSessionFixtures.ts` replaces
  it with a deterministic scenario selected by query flags (`?battle-fixture`,
  `?battle-fixture-solo`, `?battle-fixture-defeat`, `?battle-fixture-reinforcement`,
  `?battle-stability`, `?inventory-fixture`, `?search-fixture`).
- Window hooks used by the e2e tests: `__startFixtureEncounter(index)`,
  `__startBattleStabilityEncounter(index)`, `__advanceSearchFixture()`.
- A tactical battle only needs a goblin's id, not a goblin on the map. Remove reserve
  goblins from the simulation and start battles against them by id; that keeps them
  from wandering into other battles.
- `controller.startBattleForTest` publishes a snapshot. A battle started any other way
  outside a tick won't reach the UI until something else publishes.
- The generated world is 2048 × 2048. `tileAt` generates and caches each tile it
  visits, so never scan the whole map; stop as soon as you have what you need.
- To find out why a browser scenario misbehaves, replay it in Node with a temporary
  test that builds the fixture through `browserFixtureFromQuery` and drives the
  controller. That's much faster than iterating in the browser, but only for the small
  fixture maps, not the generated world.
