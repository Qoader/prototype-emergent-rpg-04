import { describe, expect, it } from 'vitest';
import { approachEdgeFromStep } from './npcBattleCommitment';

describe('approachEdgeFromStep', () => {
  it('names the battlefield edge opposite to the direction of the final step', () => {
    const at = { col: 5, row: 5 };
    expect(approachEdgeFromStep({ col: 4, row: 5 }, at)).toBe('west');
    expect(approachEdgeFromStep({ col: 6, row: 5 }, at)).toBe('east');
    expect(approachEdgeFromStep({ col: 5, row: 4 }, at)).toBe('north');
    expect(approachEdgeFromStep({ col: 5, row: 6 }, at)).toBe('south');
  });

  it('treats a standing arrival as entering from the west', () => {
    expect(approachEdgeFromStep({ col: 5, row: 5 }, { col: 5, row: 5 })).toBe('west');
  });
});
