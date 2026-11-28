import { describe, expect, it } from 'vitest';
import { MatchFormat } from '@zzjl/contracts';
import { generateFormatAwareRotation } from './format-aware-rotation';
describe('fixed pairs online scheduler dispatch', () => {
  it('keeps same-gender mixed pairs and remaining round offsets', () => {
    const result = generateFormatAwareRotation({ format: MatchFormat.MixedDoubles, participantIds: ['a', 'b', 'c', 'd'], participantGenders: { a: 'MALE', b: 'MALE', c: 'FEMALE', d: 'FEMALE' }, fixedPairs: [['a', 'b'], ['c', 'd']], courtCount: 1, rounds: 7, startRound: 4 });
    expect(result.matches).toHaveLength(7); expect(result.matches[0]!.roundNumber).toBe(4); expect(result.matches[6]!.roundNumber).toBe(10);
    for (const m of result.matches) expect([m.teamAPlayerIds, m.teamBPlayerIds]).toContainEqual(['a', 'b']);
  });
});
