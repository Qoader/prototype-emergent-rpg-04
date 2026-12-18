import type { Point, WorldMap } from './types';
import { locationAt } from './location';

const ANNOUNCEMENT_SECONDS = 2.6;

/** Announces a place name when the player enters it, then clears it after a moment. */
export function createLocationAnnouncer(map: WorldMap, announce: (label: string) => void) {
  let lastPlaceId = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
  };
  return {
    update(tile: Point) {
      const location = locationAt(map, tile);
      const id = location?.id ?? '';
      if (id === lastPlaceId) return;
      lastPlaceId = id;
      announce(location?.label ?? '');
      cancel();
      timer = setTimeout(() => announce(''), ANNOUNCEMENT_SECONDS * 1000);
    },
    destroy: cancel
  };
}
