import type { Container } from 'pixi.js';
import { TILE_SIZE } from './map';
import type { Facing } from './movement';
import type { PlayerAnimation, PlayerSprite } from './playerSprite';
import type { Point } from './types';
import type { WorldViewport } from './worldObservation';

const FOOT_Y_FRACTION = 0.75;
/** Characters stand on the lower part of their tile, not its center. */
export const WORLD_CHARACTER_Y_OFFSET = (FOOT_Y_FRACTION - 0.5) * TILE_SIZE;
/** Long frames (tab switches, hitches) never skip more than this much animation. */
const MAX_ANIMATION_STEP_SECONDS = 0.1;
/** Characters are only positioned and animated when near the viewport; the
 * margin covers sprite extent above and beside the foot position. */
const CULL_MARGIN = TILE_SIZE * 2;

type Position = Readonly<{ x: number; y: number }>;

export function positionWorldCharacter(view: Container, position: Position): void {
  const x = position.x * TILE_SIZE;
  const y = position.y * TILE_SIZE + WORLD_CHARACTER_Y_OFFSET;
  view.position.set(x, y);
  view.zIndex = y;
}

/** Walk/idle cycle that restarts whenever the animation or facing changes. */
export function createCharacterAnimator(initialPose = '') {
  let pose = initialPose;
  let time = 0;
  return (animation: PlayerAnimation, facing: Facing, deltaSeconds: number): number => {
    const next = `${animation}:${facing}`;
    time = pose === next ? time + Math.min(deltaSeconds, MAX_ANIMATION_STEP_SECONDS) : 0;
    pose = next;
    const walking = animation === 'walk';
    return Math.floor(time * (walking ? 10 : 2)) % (walking ? 4 : 2);
  };
}

const nearViewport = (position: Position, viewport: WorldViewport) => {
  const x = position.x * TILE_SIZE;
  const y = position.y * TILE_SIZE;
  return (
    x >= viewport.left - CULL_MARGIN &&
    x <= viewport.right + CULL_MARGIN &&
    y >= viewport.top - CULL_MARGIN &&
    y <= viewport.bottom + CULL_MARGIN
  );
};

type CharacterSource = {
  snapshots: () => readonly { id: string }[];
  forEachActor: (
    visit: (
      id: string,
      tile: Readonly<Point>,
      position: Position,
      facing: Facing,
      walking: boolean
    ) => void
  ) => void;
};

/** One sprite per simulated NPC, culled to the viewport and removed when its actor leaves the world. */
export function createWorldCharacterLayer(
  source: CharacterSource,
  createSprite: () => PlayerSprite,
  layer: Container,
  isHidden: (id: string) => boolean
) {
  const views = new Map<
    string,
    { sprite: PlayerSprite; animate: ReturnType<typeof createCharacterAnimator> }
  >();
  for (const { id } of source.snapshots()) {
    const sprite = createSprite();
    layer.addChild(sprite.view);
    views.set(id, { sprite, animate: createCharacterAnimator() });
  }
  const update = (viewport: WorldViewport, deltaSeconds: number) => {
    let live = 0;
    source.forEachActor((id, _tile, position, facing, walking) => {
      live++;
      const resource = views.get(id);
      if (!resource) return;
      const { view } = resource.sprite;
      view.visible = !isHidden(id) && nearViewport(position, viewport);
      if (!view.visible) return;
      const animation = walking ? 'walk' : 'idle';
      resource.sprite.setFrame(
        animation,
        facing,
        resource.animate(animation, facing, deltaSeconds)
      );
      positionWorldCharacter(view, position);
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
  const destroy = () => {
    for (const resource of views.values()) resource.sprite.view.destroy({ children: true });
    views.clear();
  };
  return { update, destroy };
}
