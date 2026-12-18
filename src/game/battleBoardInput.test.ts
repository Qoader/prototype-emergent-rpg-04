import { describe, expect, it } from 'vitest';
import { createBoardDrag, gridNavigationTarget } from './battleBoardInput';

const press = { pointerId: 1, clientX: 100, clientY: 100, button: 0, isPrimary: true };

describe('createBoardDrag', () => {
  it('treats small movement as a tap and leaves the following click alone', () => {
    const drag = createBoardDrag();
    drag.press(press, { x: 10, y: 20 });
    expect(drag.move({ pointerId: 1, clientX: 103, clientY: 104 })).toBeUndefined();
    expect(drag.release(1)).toBe(1);
    expect(drag.consumeSuppressedClick()).toBe(false);
  });

  it('pans from the press origin once past the threshold and asks for capture once', () => {
    const drag = createBoardDrag();
    drag.press(press, { x: 10, y: 20 });
    expect(drag.move({ pointerId: 1, clientX: 106, clientY: 100 })).toEqual({
      camera: { x: 16, y: 20 },
      startedDragging: true
    });
    expect(drag.move({ pointerId: 1, clientX: 90, clientY: 130 })).toEqual({
      camera: { x: 0, y: 50 },
      startedDragging: false
    });
  });

  it('swallows exactly one click after a drag', () => {
    const drag = createBoardDrag();
    drag.press(press, { x: 0, y: 0 });
    drag.move({ pointerId: 1, clientX: 200, clientY: 100 });
    drag.release(1);
    expect(drag.consumeSuppressedClick()).toBe(true);
    expect(drag.consumeSuppressedClick()).toBe(false);
  });

  it('ignores secondary buttons, non-primary pointers, and other pointer ids', () => {
    const drag = createBoardDrag();
    drag.press({ ...press, button: 2 }, { x: 0, y: 0 });
    drag.press({ ...press, isPrimary: false }, { x: 0, y: 0 });
    expect(drag.move({ pointerId: 1, clientX: 200, clientY: 100 })).toBeUndefined();
    drag.press(press, { x: 0, y: 0 });
    drag.press({ ...press, pointerId: 2 }, { x: 50, y: 50 });
    expect(drag.move({ pointerId: 2, clientX: 200, clientY: 100 })).toBeUndefined();
    expect(drag.release(2)).toBeUndefined();
    expect(drag.release(1)).toBe(1);
  });
});

describe('gridNavigationTarget', () => {
  it('moves by row and column and stops at every edge', () => {
    expect(gridNavigationTarget('ArrowRight', 0, 10, 10)).toBe(1);
    expect(gridNavigationTarget('ArrowDown', 0, 10, 10)).toBe(10);
    expect(gridNavigationTarget('ArrowUp', 3, 10, 10)).toBe(0);
    expect(gridNavigationTarget('ArrowLeft', 10, 10, 10)).toBe(10);
    expect(gridNavigationTarget('ArrowRight', 9, 10, 10)).toBe(9);
    expect(gridNavigationTarget('ArrowDown', 95, 10, 10)).toBe(99);
    expect(gridNavigationTarget('Tab', 5, 10, 10)).toBeUndefined();
  });
});
