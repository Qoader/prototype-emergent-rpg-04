import { Application, Container, Graphics } from 'pixi.js';
import { CHUNK_SIZE, chunkRangeForViewport, tileAt, TILE_SIZE } from './map';
import type { WorldMap } from './types';
import type { GameController } from './gameController';
import type { TileStore } from './tileStore';
import { cameraForPlayer } from './camera';
import { locationAt } from './location';
import { createChunkResourceRegistry } from './chunkResources';
import {
  createAdventurerSprite,
  createGoblinSprite,
  createPlayerSprite,
  type PlayerAnimation
} from './playerSprite';
import {
  drawTileGround,
  drawTileOverhang,
  fortificationOrientation,
  fortificationSectionZIndex,
  overhangZIndex
} from './tileIllustration';
import { createWorldBattleView, type WorldBattleView } from './worldBattleRendering';
import type { BattleId } from './worldBattles';
import { createSearchCueView } from './searchCueRendering';
import { tileCenterInViewport, type WorldViewport } from './worldObservation';

export type GameRuntimeOptions = {
  host: HTMLElement;
  map: WorldMap;
  controller: GameController;
  tileStore: TileStore;
  onLocation?: (label: string) => void;
  onPlayerScreenPosition?: (position: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => void;
  onError?: (failure: RuntimeFailure) => void;
  applicationFactory?: () => Application;
};
export type RuntimeFailure = {
  source: 'map';
  phase: 'initialization' | 'frame' | 'cleanup' | 'context-lost';
  cause: unknown;
};
export type GameRuntime = { destroy: () => void };

const WORLD_CHARACTER_FOOT_Y_FRACTION = 0.75;
const WORLD_CHARACTER_Y_OFFSET = (WORLD_CHARACTER_FOOT_Y_FRACTION - 0.5) * TILE_SIZE;

function positionWorldCharacter(
  view: Container,
  position: Readonly<{ x: number; y: number }>
): void {
  const x = position.x * TILE_SIZE;
  const y = position.y * TILE_SIZE + WORLD_CHARACTER_Y_OFFSET;
  view.position.set(x, y);
  view.zIndex = y;
}

function createPerfOverlay(host: HTMLElement) {
  const element = document.createElement('pre');
  element.dataset.testid = 'perf-overlay';
  element.style.cssText =
    'position:absolute;right:8px;bottom:8px;margin:0;padding:4px 6px;font:11px monospace;color:#fff3b0;background:#0d1726cc;pointer-events:none;z-index:10';
  host.appendChild(element);
  const totals = { simulate: 0, draw: 0, render: 0, worst: 0, frames: 0 };
  return {
    record(simulate: number, draw: number, render: number) {
      totals.simulate += simulate;
      totals.draw += draw;
      totals.render += render;
      totals.worst = Math.max(totals.worst, simulate + draw + render);
      if (++totals.frames < 30) return;
      const avg = (value: number) => (value / totals.frames).toFixed(2);
      element.textContent = `sim ${avg(totals.simulate)}ms  draw ${avg(totals.draw)}ms  render ${avg(totals.render)}ms  worst ${totals.worst.toFixed(1)}ms`;
      Object.assign(totals, { simulate: 0, draw: 0, render: 0, worst: 0, frames: 0 });
    },
    destroy: () => element.remove()
  };
}

export function createGameRuntime({
  host,
  map,
  controller,
  tileStore,
  onLocation,
  onPlayerScreenPosition,
  onError,
  applicationFactory
}: GameRuntimeOptions): GameRuntime {
  const movement = controller.movement;
  const app = (applicationFactory ?? (() => new Application()))();
  let disposed = false;
  let failed = false;
  let errorReported = false;
  const reportFailure = (phase: RuntimeFailure['phase'], cause: unknown) => {
    if (errorReported) return;
    errorReported = true;
    try {
      onError?.({ source: 'map', phase, cause });
    } catch {
      /* diagnostics must not break cleanup */
    }
  };
  let initialized = false;
  const world = new Container();
  const groundLayer = new Container();
  const marker = new Graphics();
  const searchProgress = new Graphics();
  const depthLayer = new Container();
  const battleOverlayLayer = new Container();
  const searchCueView = createSearchCueView();
  depthLayer.sortableChildren = true;
  const player = createPlayerSprite();
  const adventurerViews = new Map<
    string,
    { sprite: ReturnType<typeof createAdventurerSprite>; time: number; state: string }
  >();
  const goblinViews = new Map<
    string,
    { sprite: ReturnType<typeof createGoblinSprite>; time: number; state: string }
  >();
  const battleViews = new Map<BattleId, WorldBattleView>();
  let camera = { x: 0, y: 0 };
  let canvas: HTMLCanvasElement;
  let locationTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPlaceId = '';
  void app
    .init({
      background: '#0d1726',
      antialias: false,
      autoStart: false,
      resolution: Math.min(window.devicePixelRatio, 2),
      autoDensity: true,
      resizeTo: host
    })
    .then(() => {
      if (disposed) {
        app.destroy(
          { removeView: true, releaseGlobalResources: false },
          { children: true, texture: true }
        );
        return;
      }
      initialized = true;
      host.appendChild(app.canvas);
      canvas = app.canvas;
      canvas.dataset.testid = 'game-canvas';
      app.stage.addChild(world);
      // This is a Pixi resource registry, not Svelte state.
      const chunkResources = createChunkResourceRegistry();
      // Landmarks and nests are static: index them by chunk once instead of
      // scanning every one for each streamed chunk.
      const byChunk = <T extends { col: number; row: number }>(values: readonly T[]) => {
        const index = new Map<string, T[]>();
        for (const value of values) {
          const id = `${Math.floor(value.col / CHUNK_SIZE)},${Math.floor(value.row / CHUNK_SIZE)}`;
          const list = index.get(id);
          if (list) list.push(value);
          else index.set(id, [value]);
        }
        return index;
      };
      const featuresByChunk = byChunk(map.features ?? []);
      const nestsByChunk = byChunk(map.goblinNests ?? []);
      const renderChunk = (chunkCol: number, chunkRow: number) => {
        const id = `${chunkCol},${chunkRow}`;
        const ground = new Graphics();
        const overhangRows = new Map<number, Graphics>();
        const depth: Graphics[] = [];
        for (
          let row = chunkRow * CHUNK_SIZE;
          row < Math.min(map.height, (chunkRow + 1) * CHUNK_SIZE);
          row++
        )
          for (
            let col = chunkCol * CHUNK_SIZE;
            col < Math.min(map.width, (chunkCol + 1) * CHUNK_SIZE);
            col++
          ) {
            const tile = tileAt(map, { col, row });
            if (!tile) continue;
            drawTileGround(ground, tile, map);
            if (!['forest', 'rock', 'hill', 'wall', 'gate', 'tower'].includes(tile.kind)) continue;
            if (tile.kind === 'gate' && fortificationOrientation(tile, map) === 'vertical') {
              // A vertical gate has a passable opening between its two
              // sections, so each section needs its own depth position.
              const upper = new Graphics();
              upper.zIndex = fortificationSectionZIndex(tile.row, 'upper');
              drawTileOverhang(upper, tile, map, 'upper');
              depthLayer.addChild(upper);
              depth.push(upper);
              const lower = new Graphics();
              lower.zIndex = fortificationSectionZIndex(tile.row, 'lower');
              drawTileOverhang(lower, tile, map, 'lower');
              depthLayer.addChild(lower);
              depth.push(lower);
            } else {
              let layer = overhangRows.get(tile.row);
              if (!layer) {
                layer = new Graphics();
                layer.zIndex = overhangZIndex(tile.row);
                overhangRows.set(tile.row, layer);
                depthLayer.addChild(layer);
                depth.push(layer);
              }
              drawTileOverhang(layer, tile, map);
            }
          }
        groundLayer.addChild(ground);
        for (const feature of featuresByChunk.get(id) ?? []) {
          const landmark = new Graphics();
          const x = feature.col * TILE_SIZE + 24;
          const y = feature.row * TILE_SIZE + 24;
          landmark
            .rect(x - 4, y - 18, 8, 36)
            .fill('#d5c294')
            .circle(x, y - 20, 8)
            .fill('#d5c294');
          landmark.zIndex = feature.row * TILE_SIZE + TILE_SIZE;
          depthLayer.addChild(landmark);
          depth.push(landmark);
        }
        for (const nest of nestsByChunk.get(id) ?? []) {
          const x = nest.col * TILE_SIZE + 24;
          const y = nest.row * TILE_SIZE + 24;
          const camp = new Graphics()
            .ellipse(x, y + 8, 18, 7)
            .fill({ color: '#3d2d24', alpha: 0.55 })
            .poly([x - 18, y + 7, x, y - 12, x + 18, y + 7])
            .fill('#79533b')
            .poly([x - 14, y + 4, x, y - 7, x + 14, y + 4])
            .fill('#a6764e');
          camp.zIndex = y;
          depthLayer.addChild(camp);
          depth.push(camp);
        }
        chunkResources.set(id, { ground, depth });
      };
      let lastChunkWindow = '';
      // Chunks in the guard ring are off-screen prefetch: build them a few per
      // frame so crossing a chunk boundary does not build a whole row at once.
      let pendingChunks: string[] = [];
      const PREFETCH_CHUNKS_PER_FRAME = 1;
      const buildChunk = (id: string) => {
        const [x, y] = id.split(',').map(Number);
        renderChunk(x!, y!);
      };
      const syncChunks = () => {
        const viewport = { width: host.clientWidth, height: host.clientHeight };
        const range = chunkRangeForViewport(map, camera, viewport);
        const windowId = `${range.left},${range.top},${range.right},${range.bottom}`;
        if (windowId !== lastChunkWindow) {
          lastChunkWindow = windowId;
          const visible = chunkRangeForViewport(map, camera, viewport, 0);
          const needed = new Set<string>();
          pendingChunks = [];
          for (let y = range.top; y <= range.bottom; y++)
            for (let x = range.left; x <= range.right; x++) {
              const id = `${x},${y}`;
              needed.add(id);
              if (chunkResources.has(id)) continue;
              const onScreen = x >= visible.left && x <= visible.right && y >= visible.top && y <= visible.bottom;
              if (onScreen) buildChunk(id);
              else pendingChunks.push(id);
            }
          for (const [id] of chunkResources.values())
            if (!needed.has(id)) {
              chunkResources.destroy(id);
            }
          // Pathfinding can touch tiles beyond the rendered views; the store
          // keeps that cache bounded while preferring the rendered window.
          tileStore.retainChunks(needed);
        }
        for (let built = 0; built < PREFETCH_CHUNKS_PER_FRAME && pendingChunks.length; ) {
          const id = pendingChunks.shift()!;
          if (chunkResources.has(id)) continue;
          buildChunk(id);
          built++;
        }
      };
      depthLayer.addChild(player.view);
      for (const snapshot of controller.adventurers.snapshots()) {
        const sprite = createAdventurerSprite();
        depthLayer.addChild(sprite.view);
        adventurerViews.set(snapshot.id, { sprite, time: 0, state: '' });
      }
      for (const snapshot of controller.goblins.snapshots()) {
        const sprite = createGoblinSprite();
        depthLayer.addChild(sprite.view);
        goblinViews.set(snapshot.id, { sprite, time: 0, state: '' });
      }
      // Cues intentionally sit above all map characters and battle decoration.
      world.addChild(groundLayer, marker, depthLayer, searchProgress, battleOverlayLayer, searchCueView.view);
      const updateCamera = () => {
        camera = cameraForPlayer(
          movement.position,
          map,
          {
            width: host.clientWidth,
            height: host.clientHeight
          },
          TILE_SIZE
        );
        world.position.set(camera.x, camera.y);
      };
      const worldViewport = (): WorldViewport => ({
        left: -camera.x,
        top: -camera.y,
        right: -camera.x + host.clientWidth,
        bottom: -camera.y + host.clientHeight
      });
      // Calculate the initial camera before selecting the first render window.
      updateCamera();
      syncChunks();
      const follow = () => {
        updateCamera();
        syncChunks();
      };
      let animationTime = 0;
      let battleAnimationTime = 0;
      let lastAnimation: `${PlayerAnimation}:${string}` = 'idle:south';
      let lastScreen = { x: NaN, y: NaN, width: NaN, height: NaN };
      let lastMarker: { col: number; row: number } | null | undefined;
      let lastSearchProgress = -1;
      const participating = (id: string) => controller.battles.membership(id)?.stage === 'participating';
      // Characters are only positioned and animated when near the viewport;
      // the margin covers sprite extent above and beside the foot position.
      const CULL_MARGIN = TILE_SIZE * 2;
      const onScreen = (position: Readonly<{ x: number; y: number }>, viewport: WorldViewport) => {
        const x = position.x * TILE_SIZE, y = position.y * TILE_SIZE;
        return x >= viewport.left - CULL_MARGIN && x <= viewport.right + CULL_MARGIN && y >= viewport.top - CULL_MARGIN && y <= viewport.bottom + CULL_MARGIN;
      };
      type CharacterViews = Map<string, { sprite: ReturnType<typeof createAdventurerSprite>; time: number; state: string }>;
      type CharacterSource = { forEachActor: GameController['adventurers']['forEachActor'] };
      const drawCharacters = (source: CharacterSource, views: CharacterViews, viewport: WorldViewport, deltaSeconds: number) => {
        let live = 0;
        source.forEachActor((id, _tile, position, facing, walking) => {
          live++;
          const resource = views.get(id);
          if (!resource) return;
          resource.sprite.view.visible = !participating(id) && onScreen(position, viewport);
          if (!resource.sprite.view.visible) return;
          const state = `${walking ? 'walk' : 'idle'}:${facing}`;
          resource.time = resource.state === state ? resource.time + Math.min(deltaSeconds, 0.1) : 0;
          resource.state = state;
          const frameIndex = Math.floor(resource.time * (walking ? 10 : 2)) % (walking ? 4 : 2);
          resource.sprite.setFrame(walking ? 'walk' : 'idle', facing, frameIndex);
          positionWorldCharacter(resource.sprite.view, position);
        });
        // Actors are only ever removed, so a size mismatch means stale views.
        if (live === views.size) return;
        const liveIds = new Set<string>();
        source.forEachActor((id) => liveIds.add(id));
        for (const [id, resource] of views)
          if (!liveIds.has(id)) {
            resource.sprite.view.destroy({ children: true });
            views.delete(id);
          }
      };
      const draw = (deltaSeconds = 0) => {
        // Use the current camera for character and battle culling rather than
        // retaining offscreen Pixi work for every simulated actor.
        follow();
        const viewport = worldViewport();
        const walking = movement.route.length > 0;
        const animation: PlayerAnimation = walking ? 'walk' : 'idle';
        animationTime =
          lastAnimation === `${animation}:${movement.facing}`
            ? animationTime + Math.min(deltaSeconds, 0.1)
            : 0;
        lastAnimation = `${animation}:${movement.facing}`;
        const frameIndex = Math.floor(animationTime * (walking ? 10 : 2)) % (walking ? 4 : 2);
        player.setFrame(animation, movement.facing, frameIndex);
        positionWorldCharacter(player.view, movement.position);
        const screen = {
          x: movement.position.x * TILE_SIZE + camera.x,
          y: movement.position.y * TILE_SIZE + WORLD_CHARACTER_Y_OFFSET + camera.y,
          width: host.clientWidth,
          height: host.clientHeight
        };
        if (screen.x !== lastScreen.x || screen.y !== lastScreen.y || screen.width !== lastScreen.width || screen.height !== lastScreen.height) {
          lastScreen = screen;
          onPlayerScreenPosition?.(screen);
        }
        player.view.visible = controller.battles.membership('player')?.stage !== 'participating';
        drawCharacters(controller.adventurers, adventurerViews, viewport, deltaSeconds);
        drawCharacters(controller.goblins, goblinViews, viewport, deltaSeconds);
        battleAnimationTime += Math.min(deltaSeconds, 0.1);
        const battles = controller.battleSummaries();
        const visibleBattles = battles.filter((battle) => {
          const x = (battle.tile.col + 0.5) * TILE_SIZE;
          const footY = (battle.tile.row + 0.75) * TILE_SIZE;
          return (
            x + 52 >= viewport.left &&
            x - 52 <= viewport.right &&
            footY + 26 >= viewport.top &&
            footY - 80 <= viewport.bottom
          );
        });
        const liveBattleIds = new Set(visibleBattles.map((battle) => battle.id));
        for (const [id, view] of battleViews)
          if (!liveBattleIds.has(id)) {
            view.destroy();
            battleViews.delete(id);
          }
        // Battle projection is renderer-owned and directly world-anchored.
        // It intentionally never shares the destination marker's transform.
        for (const battle of visibleBattles) {
          let view = battleViews.get(battle.id);
          if (!view) {
            view = createWorldBattleView(battle);
            depthLayer.addChild(view.fighters);
            battleOverlayLayer.addChild(view.overlay);
            battleViews.set(battle.id, view);
          }
          view.update(battle, battleAnimationTime);
        }
        searchCueView.update(controller.searchCueTiles(), viewport);
        // The renderer's broad battle culling is visual only. Knowledge uses
        // the unambiguous center-of-tile rule.
        controller.observeBattles(
          visibleBattles
            .filter((battle) => tileCenterInViewport(battle.tile, viewport))
            .map((battle) => battle.id)
        );
        // Redraw overlay geometry only when what it shows has changed.
        const destination = movement.destination;
        if (destination?.col !== lastMarker?.col || destination?.row !== lastMarker?.row || lastMarker === undefined) {
          lastMarker = destination ? { ...destination } : null;
          marker.clear();
          if (destination) marker.circle(0, 0, 8).stroke({ color: '#fff3b0', width: 2, alpha: 0.9 });
          marker.position.set((destination?.col ?? 0) * TILE_SIZE + 24, (destination?.row ?? 0) * TILE_SIZE + 24);
        }
        const interaction = controller.interactionState();
        const progress = interaction.kind === 'searching' ? Math.min(1, interaction.elapsed / 5) : -1;
        // The player cannot move while searching, so progress alone decides the arc.
        if (progress !== lastSearchProgress) {
          lastSearchProgress = progress;
          searchProgress.clear();
          if (progress >= 0)
            searchProgress
              .arc(
                movement.position.x * TILE_SIZE,
                movement.position.y * TILE_SIZE - 18,
                12,
                -Math.PI / 2,
                -Math.PI / 2 + Math.PI * 2 * progress
              )
              .stroke({ color: '#fff3b0', width: 3, alpha: 0.95 });
        }
      };
      const updateLocation = () => {
        const location = locationAt(map, movement.tile);
        const id = location?.id ?? '';
        if (id === lastPlaceId) return;
        lastPlaceId = id;
        onLocation?.(location?.label ?? '');
        if (locationTimer) clearTimeout(locationTimer);
        locationTimer = setTimeout(() => {
          onLocation?.('');
        }, 2600);
      };
      // Opt-in frame timing (`?perf`): simulation, Pixi scene update, and GPU
      // submission, averaged over the last 30 frames.
      const perf = window.location?.search?.includes('perf') ? createPerfOverlay(host) : undefined;
      const tick = (ticker: { deltaMS: number }) => {
        if (disposed || failed || document.hidden) return;
        if (wasHidden) {
          wasHidden = false;
          return;
        }
        try {
          const delta = Math.min(ticker.deltaMS / 1000, 0.1);
          // Supply the last/current map viewport before simulation so an NPC
          // drop in this step can be judged at its actual event time.
          if (controller.mode === 'exploration') {
            updateCamera();
            controller.setWorldViewport(worldViewport());
          } else controller.setWorldViewport(null);
          const started = perf ? performance.now() : 0;
          controller.tick(delta);
          const simulated = perf ? performance.now() : 0;
          const paused = controller.mode !== 'exploration';
          if (paused) {
            controller.setWorldViewport(null);
            perf?.record(simulated - started, 0, 0);
            return;
          }
          updateLocation();
          draw(delta);
          const drawn = perf ? performance.now() : 0;
          app.render();
          if (perf) perf.record(simulated - started, drawn - simulated, performance.now() - drawn);
        } catch (error) {
          failed = true;
          reportFailure('frame', error);
          cleanup();
        }
      };
      let wasHidden = false;
      const visibility = () => {
        if (document.hidden) {
          wasHidden = true;
          controller.setWorldViewport(null);
        }
      };
      try {
        draw();
        app.render();
      } catch (error) {
        failed = true;
        reportFailure('frame', error);
        cleanup();
      }
      if (disposed || failed) return;
      document.addEventListener('visibilitychange', visibility);
      // TickerPlugin installs app.render at low priority during init. Remove
      // that listener so the guarded tick below is the sole render boundary.
      app.ticker.remove(app.render, app);
      app.ticker.add(tick);
      app.ticker.start();
      const pointerDown = (event: globalThis.PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        controller.pointerDown({
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType,
          button: event.button,
          rect,
          camera
        });
      };
      canvas.addEventListener('pointerdown', pointerDown);
      const contextLost = (event: Event) => {
        event.preventDefault();
        failed = true;
        reportFailure('context-lost', new Error('WebGL context lost'));
        cleanup();
      };
      canvas.addEventListener('webglcontextlost', contextLost);
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        app.ticker.remove(tick);
        app.ticker.stop();
        document.removeEventListener('visibilitychange', visibility);
        canvas.removeEventListener('pointerdown', pointerDown);
        canvas.removeEventListener('webglcontextlost', contextLost);
        if (locationTimer) clearTimeout(locationTimer);
        perf?.destroy();
        chunkResources.destroyAll();
        for (const view of battleViews.values()) view.destroy();
        battleViews.clear();
        controller.setWorldViewport(null);
        searchCueView.destroy();
        for (const resource of [...adventurerViews.values(), ...goblinViews.values()])
          resource.sprite.view.destroy({ children: true });
        adventurerViews.clear();
        goblinViews.clear();
        app.destroy(
          { removeView: true, releaseGlobalResources: false },
          { children: true, texture: true }
        );
        tileStore.clear();
      };
      // The component cleanup can happen after initialization; retain the
      // disposer so every listener and ticker is released exactly once.
      cleanup = dispose;
    })
    .catch((error: unknown) => {
      if (!disposed) {
        failed = true;
        reportFailure('initialization', error);
        cleanup();
      }
    });
  let cleanup: () => void = () => {
    disposed = true;
    if (locationTimer) clearTimeout(locationTimer);
    // If init is still pending, the .then branch observes disposed and
    // destroys the initialized application without attaching its canvas.
    if (initialized)
      app.destroy(
        { removeView: true, releaseGlobalResources: false },
        { children: true, texture: true }
      );
  };
  return { destroy: () => cleanup() };
}
