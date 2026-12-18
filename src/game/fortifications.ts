import type { CardinalDirection, Settlement } from './types';
import type { AuthoredTileEditor } from './authoredTiles';
import { isTraversableRoute } from './domainTiles';
export function authorFortifications(editor: AuthoredTileEditor, settlements: Settlement[]) {
  for (const s of settlements.filter((q) => q.kind !== 'village'))
    for (let row = s.bounds.top; row <= s.bounds.bottom; row += 1)
      for (let col = s.bounds.left; col <= s.bounds.right; col += 1)
        if (
          col === s.bounds.left ||
          col === s.bounds.right ||
          row === s.bounds.top ||
          row === s.bounds.bottom
        ) {
          const corner =
            (col === s.bounds.left || col === s.bounds.right) &&
            (row === s.bounds.top || row === s.bounds.bottom);
          editor.put(
            { col, row },
            {
              kind: corner && s.kind === 'capital' ? 'tower' : 'wall',
              walkable: false,
              settlementId: s.id
            }
          );
        }
}
export function restoreFortifiedCorners(editor: AuthoredTileEditor, settlements: Settlement[]) {
  for (const s of settlements.filter((q) => q.kind !== 'village'))
    for (const p of [
      { col: s.bounds.left, row: s.bounds.top },
      { col: s.bounds.right, row: s.bounds.top },
      { col: s.bounds.left, row: s.bounds.bottom },
      { col: s.bounds.right, row: s.bounds.bottom }
    ])
      editor.put(p, {
        kind: s.kind === 'capital' ? 'tower' : 'wall',
        walkable: false,
        settlementId: s.id
      });
}
export function deriveGates(editor: AuthoredTileEditor, settlements: Settlement[]) {
  const dirs: Array<{ direction: CardinalDirection; delta: { col: number; row: number } }> = [
    { direction: 'north', delta: { col: 0, row: -1 } },
    { direction: 'east', delta: { col: 1, row: 0 } },
    { direction: 'south', delta: { col: 0, row: 1 } },
    { direction: 'west', delta: { col: -1, row: 0 } }
  ];
  const inside = (s: Settlement, p: { col: number; row: number }) =>
    p.col > s.bounds.left &&
    p.col < s.bounds.right &&
    p.row > s.bounds.top &&
    p.row < s.bounds.bottom;
  const route = (p: { col: number; row: number }) => isTraversableRoute(editor.get(p)?.kind);
  for (const s of settlements.filter((q) => q.kind !== 'village'))
    for (let row = s.bounds.top; row <= s.bounds.bottom; row += 1)
      for (let col = s.bounds.left; col <= s.bounds.right; col += 1) {
        const p = { col, row },
          perimeter =
            col === s.bounds.left ||
            col === s.bounds.right ||
            row === s.bounds.top ||
            row === s.bounds.bottom,
          corner =
            (col === s.bounds.left || col === s.bounds.right) &&
            (row === s.bounds.top || row === s.bounds.bottom);
        if (!perimeter || corner || !route(p)) continue;
        const crossing = dirs.some(
          ({ delta }) =>
            route({ col: col + delta.col, row: row + delta.row }) &&
            inside(s, { col: col + delta.col, row: row + delta.row })
        );
        const exterior = dirs.find(({ delta }) => {
          const n = { col: col + delta.col, row: row + delta.row };
          return (
            route(n) &&
            !inside(s, n) &&
            !(
              n.col >= s.bounds.left &&
              n.col <= s.bounds.right &&
              n.row >= s.bounds.top &&
              n.row <= s.bounds.bottom
            )
          );
        });
        if (crossing && exterior) {
          editor.put(p, { kind: 'gate', walkable: true, settlementId: s.id });
          s.gates.push({
            ...p,
            id: `${s.id}-gate-${p.col}-${p.row}`,
            direction: exterior.direction
          });
        }
      }
}
