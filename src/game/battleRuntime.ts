import { inFight } from './battle/presence';
import { Application, Container } from 'pixi.js';
import { createGoblinSprite, createPlayerSprite } from './playerSprite';
import type { PlayerSprite } from './playerSprite';
import { drawBattleBoard } from './battleBoardLayers';
import type { BattleState } from './battle/types';
import type { Facing } from './movement';
import {
  animationFrame,
  combatantPose,
  spriteFootPosition,
  BATTLE_SCALE,
  BATTLE_RENDER_PADDING,
  battleSurfacePixelSize,
  EMPTY_BATTLE_OVERLAY,
  type BattleOverlayState
} from './battleRendering';
import type { BattleVisualPose } from './battleRendering';
import type { BattleCombatant } from './battle/types';

/** Rendering-only tactical view. It intentionally consumes snapshots, never rules. */
export type BattleRuntimeOptions = {
  onError?: (error: unknown) => void;
  onReady?: () => void;
  /** Internal seam for deterministic lifecycle tests. */
  applicationFactory?: () => Application;
  /** Internal seam for deterministic animation tests. */
  animationScheduler?: BattleAnimationScheduler;
};
export type BattleAnimationScheduler = {
  now: () => number;
  request: (callback: FrameRequestCallback) => number;
  cancel: (handle: number) => void;
};
export type BattleRuntime = {
  init: Promise<void>;
  update: (state: BattleState, overlay?: BattleOverlayState) => void;
  destroy: () => void;
};
type RuntimePhase = 'initializing' | 'ready' | 'failed' | 'disposed';
type CharacterAnimationState = {
  combatantId: string;
  animation: 'idle' | 'walk';
  facing: Facing;
  idleElapsedSeconds: number;
  lastSampleMs: number;
  displayedFrame: number;
};

const browserAnimationScheduler: BattleAnimationScheduler | undefined =
  typeof globalThis.requestAnimationFrame === 'function'
    ? {
        now: () => globalThis.performance.now(),
        request: (callback) => globalThis.requestAnimationFrame(callback),
        cancel: (handle) => globalThis.cancelAnimationFrame(handle)
      }
    : undefined;

/** Owns a Pixi application whose initialization is asynchronous. */
export function createBattleRuntime(
  host: HTMLElement,
  options: BattleRuntimeOptions = {}
): BattleRuntime {
  const app = (options.applicationFactory ?? (() => new Application()))();
  const stage = new Container();
  let phase: RuntimePhase = 'initializing';
  let initialized = false;
  let destroyed = false;
  let errorReported = false;
  let latestState: BattleState | undefined;
  let latestOverlay: BattleOverlayState = EMPTY_BATTLE_OVERLAY;
  const characters = new Map<string, PlayerSprite>();
  let ownedCanvas: HTMLCanvasElement | undefined;
  let readyNotified = false;
  const animationScheduler = options.animationScheduler ?? browserAnimationScheduler;
  let animationHandle: number | undefined;
  const animations = new Map<string, CharacterAnimationState>();

  const stopAnimation = () => {
    if (animationHandle === undefined || !animationScheduler) return;
    animationScheduler.cancel(animationHandle);
    animationHandle = undefined;
  };

  const reportError = (error: unknown) => {
    if (errorReported) return;
    errorReported = true;
    try {
      options.onError?.(error);
    } catch {
      /* diagnostics must not break lifecycle cleanup */
    }
  };
  const destroyInitializedApplication = () => {
    if (!initialized || destroyed) return;
    stopAnimation();
    destroyed = true;
    // The map application remains alive while a battle is mounted/unmounted.
    // Releasing Pixi's process-wide batches here invalidates the map renderer.
    try {
      app.destroy({ removeView: true, releaseGlobalResources: false }, { children: true });
    } catch (error) {
      reportError(error);
    }
    characters.clear();
    animations.clear();
    const canvas = ownedCanvas;
    ownedCanvas = undefined;
    try {
      canvas?.remove();
    } catch (error) {
      reportError(error);
    }
  };
  const synchronizeCharacter = (
    sprite: PlayerSprite,
    combatant: BattleCombatant | undefined,
    pose: BattleVisualPose | undefined,
    resource: CharacterAnimationState | undefined,
    nowMs: number
  ): CharacterAnimationState | undefined => {
    if (!combatant || !pose || !inFight(combatant)) {
      sprite.view.visible = false;
      return undefined;
    }
    const animation: CharacterAnimationState['animation'] = pose.moving ? 'walk' : 'idle';
    const changed =
      !resource ||
      resource.combatantId !== combatant.id ||
      resource.animation !== animation ||
      resource.facing !== pose.facing;
    const next = changed
      ? {
          combatantId: combatant.id,
          animation,
          facing: pose.facing,
          idleElapsedSeconds: 0,
          lastSampleMs: nowMs,
          displayedFrame: 0
        }
      : resource;
    sprite.view.visible = true;
    sprite.view.scale.set(BATTLE_SCALE);
    const foot = spriteFootPosition(pose);
    sprite.view.position.set(foot.x, foot.y);
    const frame = animationFrame(pose, next.idleElapsedSeconds);
    sprite.setFrame(animation, pose.facing, frame);
    next.displayedFrame = frame;
    return next;
  };
  const failPresentation = (error: unknown) => {
    if (phase === 'failed' || phase === 'disposed') return;
    phase = 'failed';
    stopAnimation();
    reportError(error);
    destroyInitializedApplication();
  };
  const advanceIdle = (
    sprite: PlayerSprite | undefined,
    resource: CharacterAnimationState | undefined,
    nowMs: number
  ) => {
    if (!sprite || !resource || resource.animation !== 'idle' || !sprite.view.visible) return false;
    const elapsed = Math.max(0, Math.min((nowMs - resource.lastSampleMs) / 1000, 0.1));
    resource.lastSampleMs = nowMs;
    resource.idleElapsedSeconds += elapsed;
    const frame = Math.floor(resource.idleElapsedSeconds * 2) % 2;
    if (frame === resource.displayedFrame) return false;
    sprite.setFrame('idle', resource.facing, frame);
    resource.displayedFrame = frame;
    return true;
  };
  const tickAnimation: FrameRequestCallback = () => {
    animationHandle = undefined;
    if (phase !== 'ready' || !latestState) return;
    try {
      const nowMs = animationScheduler!.now();
      // Do not use Array.some here: it short-circuits after the first sprite
      // changes, starving every later stationary combatant of idle time.
      let changed = false;
      for (const [id, sprite] of characters)
        changed = advanceIdle(sprite, animations.get(id), nowMs) || changed;
      if (changed) app.render();
      ensureAnimation();
    } catch (error) {
      failPresentation(error);
    }
  };
  const ensureAnimation = () => {
    if (!animationScheduler || animationHandle !== undefined || phase !== 'ready' || !latestState)
      return;
    animationHandle = animationScheduler.request(tickAnimation);
  };
  const draw = (state: BattleState, overlay: BattleOverlayState = EMPTY_BATTLE_OVERLAY) => {
    if (phase !== 'ready') return;
    try {
      // Board-local drawing stays independent of its protective surface margin.
      stage.position.set(BATTLE_RENDER_PADDING, BATTLE_RENDER_PADDING);
      const surface = battleSurfacePixelSize(state);
      app.renderer.resize(surface.width, surface.height);
      drawBattleBoard(stage, state, overlay);
      const nowMs = animationScheduler?.now() ?? 0;
      for (const [id, combatant] of Object.entries(state.combatants)) {
        let sprite = characters.get(id);
        if (!sprite) {
          sprite = combatant.kind === 'goblin' ? createGoblinSprite() : createPlayerSprite();
          characters.set(id, sprite);
          stage.addChild(sprite.view);
        }
        const resource = synchronizeCharacter(
          sprite,
          combatant,
          combatantPose(state, combatant),
          animations.get(id),
          nowMs
        );
        if (resource) animations.set(id, resource);
        else animations.delete(id);
      }
      for (const [id, sprite] of characters) if (!state.combatants[id]) sprite.view.visible = false;
      app.render();
      if (!readyNotified) {
        readyNotified = true;
        options.onReady?.();
      }
      ensureAnimation();
    } catch (error) {
      failPresentation(error);
    }
  };
  const init = Promise.resolve()
    .then(() =>
      app.init({
        backgroundAlpha: 0,
        antialias: false,
        autoStart: false,
        resolution: 1,
        resizeTo: host
      })
    )
    .then(() => {
      initialized = true;
      try {
        // Save the view before destruction can clear the renderer. Cleanup
        // must only remove the canvas created by this runtime, since the host
        // may contain another renderer at the same time.
        ownedCanvas = app.canvas;
        if (phase === 'disposed') {
          destroyInitializedApplication();
          return;
        }
        app.stage.addChild(stage);
        host.appendChild(app.canvas);
        phase = 'ready';
        if (latestState) draw(latestState, latestOverlay);
      } catch (error) {
        phase = 'failed';
        reportError(error);
        destroyInitializedApplication();
      }
    })
    .catch((error: unknown) => {
      // A component that has already unmounted no longer has a user-visible
      // battle-art surface. The rejection is still observed, but must not
      // produce a late error update against a replacement component.
      if (phase === 'disposed') return;
      phase = 'failed';
      reportError(error);
    });
  const update = (state: BattleState, overlay: BattleOverlayState = EMPTY_BATTLE_OVERLAY) => {
    if (phase === 'disposed' || phase === 'failed') return;
    latestState = state;
    latestOverlay = overlay;
    if (phase === 'ready') draw(state, overlay);
  };
  const destroy = () => {
    if (phase === 'disposed') return;
    phase = 'disposed';
    latestState = undefined;
    latestOverlay = EMPTY_BATTLE_OVERLAY;
    if (initialized) destroyInitializedApplication();
  };
  return { init, update, destroy };
}
