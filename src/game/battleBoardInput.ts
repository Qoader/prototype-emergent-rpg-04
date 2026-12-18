type Offset = { x: number; y: number };
type PointerSample = { pointerId: number; clientX: number; clientY: number };

/** Movement below this distance is still a tap, not a drag. */
const DRAG_THRESHOLD_PX = 6;

/**
 * Press, drag, release state for panning the battle board. It knows nothing
 * of the DOM: the caller applies pointer capture and the returned camera.
 */
export function createBoardDrag() {
  let phase: 'idle' | 'pressed' | 'dragging' = 'idle';
  let pointerId = -1;
  let start: Offset = { x: 0, y: 0 };
  let origin: Offset = { x: 0, y: 0 };
  let suppressClick = false;
  return {
    /** Starts tracking a primary-button press. Ignored while another press is active. */
    press(event: PointerSample & { button: number; isPrimary: boolean }, camera: Offset) {
      if (phase !== 'idle' || event.button !== 0 || !event.isPrimary) return;
      phase = 'pressed';
      pointerId = event.pointerId;
      suppressClick = false;
      start = { x: event.clientX, y: event.clientY };
      origin = { ...camera };
    },
    /**
     * The camera for this pointer position once past the drag threshold.
     * `startedDragging` is true on the move that crossed it: capture the pointer then.
     */
    move(event: PointerSample): { camera: Offset; startedDragging: boolean } | undefined {
      if (phase === 'idle' || event.pointerId !== pointerId) return undefined;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (phase === 'pressed' && dx * dx + dy * dy < DRAG_THRESHOLD_PX ** 2) return undefined;
      const startedDragging = phase === 'pressed';
      phase = 'dragging';
      return { camera: { x: origin.x + dx, y: origin.y + dy }, startedDragging };
    },
    /** Ends the active press; returns its pointer id so the caller can release capture. */
    release(id: number): number | undefined {
      if (phase === 'idle' || id !== pointerId) return undefined;
      // A drag ends with a click on whatever cell is under the pointer; swallow it.
      suppressClick = phase === 'dragging';
      phase = 'idle';
      pointerId = -1;
      return id;
    },
    /** True once for the click that follows a drag. */
    consumeSuppressedClick() {
      const suppressed = suppressClick;
      suppressClick = false;
      return suppressed;
    }
  };
}

/** The cell an arrow key moves focus to, clamped at the board's edges; undefined for other keys. */
export function gridNavigationTarget(
  key: string,
  index: number,
  width: number,
  height: number
): number | undefined {
  switch (key) {
    case 'ArrowUp':
      return Math.max(0, index - width);
    case 'ArrowDown':
      return Math.min(width * height - 1, index + width);
    case 'ArrowLeft':
      return index % width ? index - 1 : index;
    case 'ArrowRight':
      return index % width < width - 1 ? index + 1 : index;
    default:
      return undefined;
  }
}
