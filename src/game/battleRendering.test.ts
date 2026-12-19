import { describe, expect, it } from 'vitest';
import {
  animationFrame,
  battleSurfacePixelSize,
  combatantPose,
  spriteFootPosition,
  BATTLE_RENDER_PADDING,
  BATTLE_SCALE,
  BATTLE_TILE_SIZE
} from './battleRendering';
import { createBattle } from './battle/engine';

describe('battle rendering coordinates', () => {
  it('anchors a stationary actor’s feet inside its occupied cell', () => {
    const state = createBattle('goblin');
    const foot = spriteFootPosition(combatantPose(state, state.combatants.player));
    expect(foot).toEqual({ x: 2.5 * BATTLE_TILE_SIZE, y: 5 * BATTLE_TILE_SIZE - 5 });
    expect(BATTLE_SCALE).toBe(1);
  });

  it('uses typed visual facing and elapsed time for walking frames', () => {
    const state = createBattle('goblin');
    state.visual = { player: { x: 2.75, y: 4.5, facing: 'east', moving: true, elapsed: 0.31 } };
    const pose = combatantPose(state, state.combatants.player);
    expect(pose.facing).toBe('east');
    expect(spriteFootPosition(pose)).toEqual({ x: 132, y: 235 });
    expect(animationFrame(pose)).toBe(3);
    expect(animationFrame({ ...pose, moving: false })).toBe(0);
    expect(animationFrame({ ...pose, moving: false }, 0.5)).toBe(1);
    expect(animationFrame({ ...pose, moving: false }, 1)).toBe(0);
    // Walking remains wholly driven by playback elapsed time.
    expect(animationFrame(pose, 0.5)).toBe(3);
  });

  it('adds drawing padding without changing the logical grid dimensions', () => {
    const state = createBattle('goblin');
    expect(battleSurfacePixelSize(state)).toEqual({
      width: state.width * BATTLE_TILE_SIZE + BATTLE_RENDER_PADDING * 2,
      height: state.height * BATTLE_TILE_SIZE + BATTLE_RENDER_PADDING * 2
    });
  });

  it('rounds only displayed foot positions, leaving the visual pose intact', () => {
    const pose = { x: 2.5101, y: 4.5001, facing: 'east' as const, moving: true, elapsed: 0.31 };
    expect(spriteFootPosition(pose)).toEqual({ x: 120, y: 235 });
    expect(pose).toEqual({ x: 2.5101, y: 4.5001, facing: 'east', moving: true, elapsed: 0.31 });
  });
});
