import { describe, expect, it } from 'vitest';
import { createBattle } from './battle/engine';
import {
  clampBattleCameraAxis,
  createBattleBoardCamera,
  revealBattleCameraAxis
} from './battleBoardCamera';
import { battleSurfacePixelSize } from './battleRendering';

describe('battle camera axis maths', () => {
  it('centers or clamps the padded surface on integer camera pixels', () => {
    expect(clampBattleCameraAxis(-3.4, 600, 496)).toBe(52);
    expect(clampBattleCameraAxis(-600.6, 320, 496)).toBe(-176);
    expect(clampBattleCameraAxis(3.6, 320, 496)).toBe(0);
  });

  it('reveals a focus target including its drawing allowance', () => {
    expect(revealBattleCameraAxis(0, 160, 496, 328, 392)).toBe(-232);
    expect(revealBattleCameraAxis(-240, 160, 496, 0, 64)).toBe(0);
  });
});

describe('battle board camera', () => {
  const battle = createBattle('goblin');
  const small = { width: 160, height: 160 };
  const setup = () => {
    const camera = createBattleBoardCamera();
    camera.setSurface(battleSurfacePixelSize(battle));
    return camera;
  };

  it('clamps every move to the surface', () => {
    const camera = setup();
    camera.moveTo({ x: 50, y: -10_000 }, small);
    const surface = battleSurfacePixelSize(battle);
    expect(camera.position()).toEqual({ x: 0, y: small.height - surface.height });
  });

  it('centres a surface that fits inside the viewport', () => {
    const camera = setup();
    const surface = battleSurfacePixelSize(battle);
    const large = { width: surface.width + 100, height: surface.height + 40 };
    camera.center(battle, large);
    expect(camera.position()).toEqual({ x: 50, y: 20 });
  });

  it('reveals an off-screen cell and leaves a visible one alone', () => {
    const camera = setup();
    camera.moveTo({ x: 0, y: 0 }, small);
    camera.revealCell(0, battle.width, small);
    expect(camera.position()).toEqual({ x: 0, y: 0 });
    camera.revealCell(battle.width - 1, battle.width, small);
    expect(camera.position().x).toBeLessThan(0);
    expect(camera.position().y).toBe(0);
  });

  it('keeps the centred surface point in place on resize', () => {
    const camera = setup();
    camera.moveTo({ x: -100, y: -100 }, small);
    camera.resize(small, { width: 200, height: 200 });
    expect(camera.position()).toEqual({ x: -80, y: -80 });
  });
});
