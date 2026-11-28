import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateFixedPairMatches, validateFixedPairs, validatePairLineup, adjustPairLineup } from './fixed-partners';
const roster = (count: number) => Array.from({ length: count }, (_, i) => ({ participantNumber: String(i + 1), gender: i % 2 ? 'FEMALE' : 'MALE', status: 'ACTIVE' }));
describe('fixed partner hard constraints', () => {
  it('keeps the online/offline implementation identical', () => {
    expect(readFileSync(new URL('./fixed-partners.ts', import.meta.url), 'utf8')).toBe(readFileSync(new URL('../../../packages/contracts/src/fixed-partners.ts', import.meta.url), 'utf8'));
  });
  it.each([6, 8, 12])('keeps pairs together with unique players and all 20 rounds for %s people', (count) => {
    const players = roster(count); const pairs = [['1', '2'], ['3', '4']];
    const matches = generateFixedPairMatches({ format: 'DOUBLES', players, pairs, courtCount: Math.floor(count / 4), rounds: 20 });
    expect(matches).toHaveLength(Math.floor(count / 4) * 20);
    for (let round = 1; round <= 20; round++) {
      const ids = matches.filter((m) => m.roundNumber === round).flatMap((m) => [...m.teamAPlayerIds, ...m.teamBPlayerIds]);
      expect(new Set(ids).size).toBe(ids.length);
    }
    for (const m of matches) expect(() => validatePairLineup('DOUBLES', players, pairs, m.teamAPlayerIds, m.teamBPlayerIds)).not.toThrow();
  });
  it('allows same-gender fixed teams in mixed doubles, while free teams remain mixed', () => {
    const players = roster(8); const pairs = [['1', '3'], ['2', '4']];
    const matches = generateFixedPairMatches({ format: 'MIXED_DOUBLES', players, pairs, courtCount: 2, rounds: 10 });
    expect(matches).toHaveLength(20);
    for (const m of matches) expect(() => validatePairLineup('MIXED_DOUBLES', players, pairs, m.teamAPlayerIds, m.teamBPlayerIds)).not.toThrow();
    expect(matches.some((m) => [m.teamAPlayerIds, m.teamBPlayerIds].some((t) => t.includes('1') && t.includes('3')))).toBe(true);
  });
  it('rejects overlapping, missing, withdrawn, singles pairs and infeasible mixed setups', () => {
    const players = roster(4);
    for (const pairs of [[['1', '1']], [['1', '2'], ['2', '3']], [['1', '99']]]) expect(() => validateFixedPairs('DOUBLES', players, pairs)).toThrow();
    expect(() => validateFixedPairs('SINGLES', players, [['1', '2']])).toThrow();
    expect(() => validateFixedPairs('DOUBLES', [{ ...players[0]!, status: 'WITHDRAWN' }, ...players.slice(1)], [['1', '2']])).toThrow();
    expect(() => generateFixedPairMatches({ format: 'MIXED_DOUBLES', players, pairs: [['1', '3']], courtCount: 1, rounds: 10 })).toThrow('无法组成');
  });
  it('replaces whole fixed teams when manually selecting one partner', () => {
    const players = roster(8); const pairs = [['1', '2'], ['5', '6']];
    const next = adjustPairLineup('DOUBLES', players, pairs, ['1', '2', '3', '4'], 0, '5');
    expect(next.slice(0, 2)).toEqual(['5', '6']); expect(next.slice(2)).toEqual(['3', '4']);
    expect(() => validatePairLineup('DOUBLES', players, pairs, ['1', '3'], ['2', '4'])).toThrow('固定搭子');
  });
  it('balances play counts and limits consecutive play to two when three teams can rotate', () => {
    const matches = generateFixedPairMatches({ format: 'DOUBLES', players: roster(6), pairs: [['1', '2'], ['3', '4']], courtCount: 1, rounds: 20 });
    const counts: number[] = [];
    for (const player of roster(6)) {
      let count = 0; let streak = 0;
      for (const m of matches) {
        const playing = [...m.teamAPlayerIds, ...m.teamBPlayerIds].includes(player.participantNumber);
        streak = playing ? streak + 1 : 0; if (playing) count++;
        expect(streak).toBeLessThanOrEqual(2);
      }
      counts.push(count);
    }
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });
  it('keeps all 320 matches for 64 players without duplicating players within a round', () => {
    const players = roster(64); const pairs = [['1', '2']];
    const matches = generateFixedPairMatches({ format: 'DOUBLES', players, pairs, courtCount: 16, rounds: 20 });
    expect(matches).toHaveLength(320);
    for (let round = 1; round <= 20; round++) {
      const ids = matches.filter((m) => m.roundNumber === round).flatMap((m) => [...m.teamAPlayerIds, ...m.teamBPlayerIds]);
      expect(new Set(ids).size).toBe(64);
    }
  });
});
