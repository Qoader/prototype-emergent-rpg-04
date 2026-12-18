import type { Settlement } from './types';
import type { AuthoredTileEditor } from './authoredTiles';
import { clusteredNoise, hash } from './terrain';
import { isTraversableRoute } from './domainTiles';
export function placeHousing(editor: AuthoredTileEditor, settlements: Settlement[], seed: number) {
  for (const s of settlements) {
    const { left, right, top, bottom } = s.bounds,
      plazaRadius = s.kind === 'capital' ? 2 : 1;
    const sources = [...editor.entries()]
      .map(([, t]) => t)
      .filter(
        (t) =>
          t.col >= left &&
          t.col <= right &&
          t.row >= top &&
          t.row <= bottom &&
          isTraversableRoute(t.kind)
      );
    const candidates: Array<{ col: number; row: number; score: number }> = [];
    for (let row = top + 1; row <= bottom - 1; row += 1)
      for (let col = left + 1; col <= right - 1; col += 1) {
        if (
          s.kind !== 'village' &&
          Math.abs(col - s.col) <= plazaRadius &&
          Math.abs(row - s.row) <= plazaRadius
        )
          continue;
        const existing = editor.get({ col, row });
        if (
          existing &&
          (isTraversableRoute(existing.kind) ||
            existing.kind === 'wall' ||
            existing.kind === 'tower')
        )
          continue;
        let distance = 0x7fffffff;
        for (const source of sources)
          distance = Math.min(distance, Math.abs(col - source.col) + Math.abs(row - source.row));
        const routeScore = sources.length ? 1 / (distance + 1) : 0;
        candidates.push({
          col,
          row,
          score:
            clusteredNoise(seed + s.id.length * 7919, col, row) * 0.72 +
            routeScore * 0.9 +
            hash(seed ^ 0x9e3779b9, col, row) * 0.08
        });
      }
    const count = Math.floor(candidates.length * 0.35);
    candidates.sort((a, b) => b.score - a.score || a.row - b.row || a.col - b.col);
    for (const p of candidates.slice(0, count))
      editor.put(p, { kind: 'house', walkable: false, settlementId: s.id });
  }
}
