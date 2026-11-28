import { beforeEach, describe, expect, it } from 'vitest';
import { Gender, MatchFormat, RegistrationMode } from '../shared/contracts';
import { beginOfflineSession, createOfflineEvent, listOfflineMatches, updateOfflineScore, updateOfflineFixedPairs, confirmOfflineWithdraw, getOfflineEvent, listOfflineRankings, updateOfflinePlayers, previewOfflineWithdraw } from './offline-session';
import { completeEventShare } from './match-share';
import { parseEventTransfer, formatLegacyEventTransfer, formatEventTransfer } from '../shared/event-transfer';
import { validatePairLineup } from '../shared/fixed-partners';
const draft = (format = MatchFormat.Doubles) => ({ title: '搭子测试', matchFormat: format, registrationMode: RegistrationMode.OrganizerManaged, courtCount: 1, scoreTo: 21 as const, rounds: 10,
  fixedPairs: [['1', '3'], ['2', '4']], manualParticipants: Array.from({ length: 8 }, (_, i) => ({ localId: String(i), participantNumber: String(i + 1), nickname: `测试${i}`, gender: i % 2 ? Gender.Female : Gender.Male })),
});
describe('fixed pairs across lifecycle and compact transfer', () => {
  beforeEach(() => beginOfflineSession([]));
  it('keeps started matches and points while replacing pairs and regenerating exactly 10 rounds', () => {
    const event = createOfflineEvent(draft()); const first = listOfflineMatches(event.id, 'ALL')[0]!;
    updateOfflineScore(event.id, first.id, 21, 18); const points = listOfflineRankings(event.id).map((r) => [r.participantId, r.points]);
    updateOfflineFixedPairs(event.id, [['1', '5']]);
    const matches = listOfflineMatches(event.id, 'ALL'); expect(matches).toHaveLength(10);
    expect(matches[0]!.id).toBe(first.id); expect(matches[0]!.teamAScore).toBe(21);
    expect(listOfflineRankings(event.id).map((r) => [r.participantId, r.points])).toEqual(points);
    const current = getOfflineEvent(event.id);
    for (const m of matches.slice(1)) validatePairLineup(current.matchFormat, current.participants!, current.fixedPairs!, m.players.filter((p) => p.side === 'A').map((p) => p.participant.participantNumber), m.players.filter((p) => p.side === 'B').map((p) => p.participant.participantNumber));
  });
  it('unpairs the withdrawn player, keeps the partner active and does not change round count', () => {
    const event = createOfflineEvent(draft(MatchFormat.MixedDoubles)); const player = event.participants!.find((p) => p.participantNumber === '1')!;
    expect(previewOfflineWithdraw(event.id, player.id).message).toContain('解除');
    const next = confirmOfflineWithdraw(event.id, player.id);
    expect(next.fixedPairs).toEqual([['2', '4']]); expect(next.participants!.find((p) => p.participantNumber === '3')!.status).toBe('ACTIVE');
    expect(listOfflineMatches(event.id, 'ALL')).toHaveLength(10);
  });
  it('rolls back infeasible pair changes and rejects manual splitting of pairs', () => {
    const event = createOfflineEvent(draft()); const before = listOfflineMatches(event.id, 'ALL');
    expect(() => updateOfflineFixedPairs(event.id, [['1', '2'], ['2', '3']])).toThrow();
    expect(listOfflineMatches(event.id, 'ALL')).toEqual(before); expect(getOfflineEvent(event.id).fixedPairs).toEqual(event.fixedPairs);
    const ids = new Map(event.participants!.map((p) => [p.participantNumber, p.id]));
    expect(() => updateOfflinePlayers(event.id, before[0]!.id, [ids.get('1')!, ids.get('2')!], [ids.get('3')!, ids.get('4')!])).toThrow('固定搭子');
  });
  it('round-trips compact JSON including same-gender mixed pairs and rejects truncation/index tampering', () => {
    const event = createOfflineEvent(draft(MatchFormat.MixedDoubles));
    const text = completeEventShare(event, listOfflineMatches(event.id, 'ALL')); const data = parseEventTransfer(text);
    expect(text.startsWith('{"v":2')).toBe(true); expect(data.fixedPairs).toEqual(event.fixedPairs);
    expect(data.matches).toHaveLength(10); expect(formatEventTransfer(data)).toBe(text);
    expect(() => parseEventTransfer(text.slice(0, -3))).toThrow();
    const obj = JSON.parse(text); obj.m[0][2][0] = 99;
    expect(() => parseEventTransfer(JSON.stringify(obj))).toThrow();
  });
  it('reduces size substantially and still imports legacy v1 text', () => {
    const event = createOfflineEvent({ ...draft(), fixedPairs: [] });
    const data = parseEventTransfer(completeEventShare(event, listOfflineMatches(event.id, 'ALL')));
    const legacy = formatLegacyEventTransfer(data); const compact = formatEventTransfer(data);
    expect(parseEventTransfer(legacy)).toEqual({ ...data, fixedPairs: undefined });
    expect(new TextEncoder().encode(compact).length).toBeLessThan(new TextEncoder().encode(legacy).length * 0.6);
  });
});
