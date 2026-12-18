import { Application, Container } from 'pixi.js';
import { TILE_SIZE } from './map';
import type { WorldMap } from './types';
import type { GameController } from './gameController';
import type { TileStore } from './tileStore';
import { cameraForPlayer } from './camera';
import { createAdventurerSprite, createGoblinSprite, createPlayerSprite } from './playerSprite';
import { createWorldBattleLayer } from './worldBattleRendering';
import { createSearchCueView } from './searchCueRendering';
import { tileCenterInViewport, type WorldViewport } from './worldObservation';
import { createWorldChunkStreamer } from './worldChunkRendering';
import {
  createCharacterAnimator,
  createWorldCharacterLayer,
  positionWorldCharacter,
  WORLD_CHARACTER_Y_OFFSET
} from './worldCharacterRendering';
import { createDestinationMarker, createSearchProgressIndicator } from './explorationOverlays';
import { createLocationAnnouncer } from './locationAnnouncer';
import { createPerfOverlay } from './perfOverlay';

export type PlayerScreenPosition = { x: number; y: number; width: number; height: number };
export type GameRuntimeOptions = {
  host: HTMLElement;
  map: WorldMap;
  controller: GameController;
  tileStore: TileStore;
  onLocation?: (label: string) => void;
  onPlayerScreenPosition?: (position: PlayerScreenPosition) => void;
  onError?: (failure: RuntimeFailure) => void;
  applicationFactory?: () => Application;
};
export type RuntimeFailure = {
  source: 'map';
  phase: 'initialization' | 'frame' | 'cleanup' | 'context-lost';
  cause: unknown;
};
export type GameRuntime = { destroy: () => void };

const MAX_FRAME_SECONDS = 0.1;
const DESTROY_OPTIONS = [
  { removeView: true, releaseGlobalResources: false },
  { children: true, texture: true }
] as const;

/**
 * Owns the exploration map's Pixi application: its asynchronous startup, the
 * frame loop that ticks the controller and redraws the scene, input wiring,
 * and one-time disposal. Each scene layer draws itself.
 */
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
  const depthLayer = new Container();
  depthLayer.sortableChildren = true;
  const battleOverlayLayer = new Container();
  const marker = createDestinationMarker();
  const searchProgress = createSearchProgressIndicator();
  const searchCueView = createSearchCueView();
  const player = createPlayerSprite();
  const locationAnnouncer = createLocationAnnouncer(map, (label) => onLocation?.(label));
  let camera = { x: 0, y: 0 };
  let canvas: HTMLCanvasElement;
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
        app.destroy(...DESTROY_OPTIONS);
        return;
      }
      initialized = true;
      host.appendChild(app.canvas);
      canvas = app.canvas;
      canvas.dataset.testid = 'game-canvas';
      app.stage.addChild(world);

      const viewportSize = () => ({ width: host.clientWidth, height: host.clientHeight });
      const chunks = createWorldChunkStreamer({ map, tileStore, groundLayer, depthLayer });
      const participating = (id: string) =>
        controller.battles.membership(id)?.stage === 'participating';
      depthLayer.addChild(player.view);
      const adventurerLayer = createWorldCharacterLayer(
        controller.adventurers,
        createAdventurerSprite,
        depthLayer,
        participating
      );
      const goblinLayer = createWorldCharacterLayer(
        controller.goblins,
        createGoblinSprite,
        depthLayer,
        participating
      );
      const battleLayer = createWorldBattleLayer(depthLayer, battleOverlayLayer);
      // Cues intentionally sit above all map characters and battle decoration.
      world.addChild(
        groundLayer,
        marker.view,
        depthLayer,
        searchProgress.view,
        battleOverlayLayer,
        searchCueView.view
      );

      const updateCamera = () => {
        camera = cameraForPlayer(movement.position, map, viewportSize(), TILE_SIZE);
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
      chunks.sync(camera, viewportSize());

      const animatePlayer = createCharacterAnimator('idle:south');
      let lastScreen: PlayerScreenPosition = { x: NaN, y: NaN, width: NaN, height: NaN };
      const drawPlayer = (deltaSeconds: number) => {
        const animation = movement.route.length > 0 ? 'walk' : 'idle';
        player.setFrame(
          animation,
          movement.facing,
          animatePlayer(animation, movement.facing, deltaSeconds)
        );
        positionWorldCharacter(player.view, movement.position);
        player.view.visible = !participating('player');
        const screen = {
          x: movement.position.x * TILE_SIZE + camera.x,
          y: movement.position.y * TILE_SIZE + WORLD_CHARACTER_Y_OFFSET + camera.y,
          ...viewportSize()
        };
        if (
          screen.x !== lastScreen.x ||
          screen.y !== lastScreen.y ||
          screen.width !== lastScreen.width ||
          screen.height !== lastScreen.height
        ) {
          lastScreen = screen;
          onPlayerScreenPosition?.(screen);
        }
      };
      const draw = (deltaSeconds = 0) => {
        // Use the current camera for character and battle culling rather than
        // retaining offscreen Pixi work for every simulated actor.
        updateCamera();
        chunks.sync(camera, viewportSize());
        const viewport = worldViewport();
        drawPlayer(deltaSeconds);
        adventurerLayer.update(viewport, deltaSeconds);
        goblinLayer.update(viewport, deltaSeconds);
        const visibleBattles = battleLayer.update(
          controller.battleSummaries(),
          viewport,
          deltaSeconds
        );
        searchCueView.update(controller.searchCueTiles(), viewport);
        // Knowledge uses the unambiguous center-of-tile rule, not the broad
        // visual culling above.
        controller.observeBattles(
          visibleBattles
            .filter((battle) => tileCenterInViewport(battle.tile, viewport))
            .map((battle) => battle.id)
        );
        marker.update(movement.destination);
        searchProgress.update(controller.interactionState(), movement.position);
      };

      const perf = window.location?.search?.includes('perf') ? createPerfOverlay(host) : undefined;
      let wasHidden = false;
      const tick = (ticker: { deltaMS: number }) => {
        if (disposed || failed || document.hidden) return;
        if (wasHidden) {
          wasHidden = false;
          return;
        }
        try {
          const delta = Math.min(ticker.deltaMS / 1000, MAX_FRAME_SECONDS);
          // Supply the last/current map viewport before simulation so an NPC
          // drop in this step can be judged at its actual event time.
          if (controller.mode === 'exploration') {
            updateCamera();
            controller.setWorldViewport(worldViewport());
          } else controller.setWorldViewport(null);
          const started = perf ? performance.now() : 0;
          controller.tick(delta);
          const simulated = perf ? performance.now() : 0;
          if (controller.mode !== 'exploration') {
            controller.setWorldViewport(null);
            perf?.record(simulated - started, 0, 0);
            return;
          }
          locationAnnouncer.update(movement.tile);
          draw(delta);
          const drawn = perf ? performance.now() : 0;
          app.render();
          perf?.record(simulated - started, drawn - simulated, performance.now() - drawn);
        } catch (error) {
          failed = true;
          reportFailure('frame', error);
          cleanup();
        }
      };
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
        controller.pointerDown({
          clientX: event.clientX,
          clientY: event.clientY,
          pointerType: event.pointerType,
          button: event.button,
          rect: canvas.getBoundingClientRect(),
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
        locationAnnouncer.destroy();
        perf?.destroy();
        chunks.destroy();
        battleLayer.destroy();
        controller.setWorldViewport(null);
        searchCueView.destroy();
        adventurerLayer.destroy();
        goblinLayer.destroy();
        app.destroy(...DESTROY_OPTIONS);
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
    locationAnnouncer.destroy();
    // If init is still pending, the .then branch observes disposed and
    // destroys the initialized application without attaching its canvas.
    if (initialized) app.destroy(...DESTROY_OPTIONS);
  };
  return { destroy: () => cleanup() };
}
