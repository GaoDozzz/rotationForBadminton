import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyRelay, emptyRelay, generateRelayPlan, packRelay, relayRankings, replayRelay, unpackRelay, type Action, type Lineup } from './team-relay';

const name: Action = ['n', '测试团体活动', true];
const roster: Action[] = [name, ['t', '青队'], ['t', '蓝队']];
for (const side of [0, 1]) for (let id = 0; id < 6; id++) roster.push(['p', side, `队${side}选手${id}`, id < 3 ? 'M' : 'F']);
const plan: Lineup[] = Array.from({ length: 9 }, (_, index) => index % 2 ? [[2, 3], [2, 3]] : [[0, 1], [0, 1]]);
const starter: Action[] = [...roster, ['f', 0, 1, plan], ['s', 0]];

describe('百分大战', () => {
  it('两端规则完全一致', () => {
    expect(readFileSync(new URL('./team-relay.ts', import.meta.url), 'utf8')).toBe(readFileSync(new URL('../../../packages/contracts/src/team-relay.ts', import.meta.url), 'utf8'));
  });
  it('20:1、1:20 两段后累计 21:21，下一段单独计分', () => {
    const state = replayRelay([...starter, ['b', 0, [20, 1]], ['c', 0], ['b', 0, [1, 20]], ['c', 0]]);
    expect(state.fixtures[0]!.play).toMatchObject({ total: [21, 21], local: [0, 0], current: 2, phase: 'playing' });
  });
  it('可以启用第 9 段，100 分在段中直接结束', () => {
    const actions = [...starter];
    for (let segment = 0; segment < 8; segment++) {
      actions.push(['b', 0, segment % 2 ? [1, 20] : [20, 1]], ['c', 0]);
    }
    actions.push(['b', 0, [16, 15]]);
    const state = replayRelay(unpackRelay(packRelay(actions)));
    expect(state.fixtures[0]!.play).toMatchObject({ total: [100, 99], local: [16, 15], current: 8, phase: 'finished', winner: 0 });
    expect(relayRankings(state).teams[0]).toMatchObject({ points: 2, difference: 1 });
    expect(() => applyRelay(state, ['g', 0, 0])).toThrow();
    expect(applyRelay(state, ['u', 0]).fixtures[0]!.play).toMatchObject({ total: [84, 84], phase: 'playing' });
  });
  it('备用段不计出场，段内替补只按实际在场积分', () => {
    const actions: Action[] = [...starter, ['b', 0, [4, 1]], ['h', 0], ['x', 0, [[0, 4], [0, 1]]], ['h', 0], ['b', 0, [20, 4]], ['c', 0]];
    for (let segment = 1; segment < 5; segment++) {
      actions.push(['b', 0, [20, 0]]);
      if (segment < 4) actions.push(['c', 0]);
    }
    const state = replayRelay(actions);
    expect(state.fixtures[0]!.play?.segments).toHaveLength(5);
    const rows = relayRankings(state).people;
    expect(rows.find((p) => p.index === 0 && p.playerIndex === 1)).toMatchObject({ played: 3, difference: 43 });
    expect(rows.find((p) => p.index === 0 && p.playerIndex === 4)).toMatchObject({ played: 1, difference: 13 });
    expect(rows.find((p) => p.index === 0 && p.playerIndex === 5)).toMatchObject({ played: 0, difference: 0 });
  });
  it('弃权计胜负，实打分保留，个人不计积分', () => {
    const state = replayRelay([...starter, ['b', 0, [5, 9]], ['w', 0, 0]]);
    expect(state.fixtures[0]!.play?.total).toEqual([5, 9]);
    const ranks = relayRankings(state);
    expect(ranks.teams[0]).toMatchObject({ index: 1, points: 2, scored: 0 });
    expect(ranks.people.every((p) => p.played === 0)).toBe(true);
  });
  it('上一段出错时，可预览并退回该段触发换人前，清除下一段比分', () => {
    const state = replayRelay([...starter, ['b', 0, [16, 12]], ['b', 0, [20, 13]], ['c', 0], ['b', 0, [4, 9]], ['r', 0]]);
    expect(state.fixtures[0]!.play).toMatchObject({ total: [16, 12], local: [16, 12], current: 0, phase: 'playing' });
    expect(state.fixtures[0]!.play?.segments).toHaveLength(1);
  });
  it('同一段不能重复上同一人，相邻段不可共用队员，且不能跨节点补录', () => {
    const before = replayRelay(starter);
    expect(() => applyRelay(before, ['b', 0, [20, 20]])).toThrow();
    expect(() => applyRelay(before, ['b', 0, [21, 1]])).toThrow();
    expect(() => applyRelay(before, ['l', 0, 2, [[0, 2], [1, 1]]])).toThrow();
    expect(() => applyRelay(before, ['l', 0, 1, [[0, 4], [2, 3]]])).toThrow();
    expect(before.fixtures[0]!.play?.total).toEqual([0, 0]);
  });
  it('9 段随机方案兼顾各人出场，重排保留锁定阵容', () => {
    const state = replayRelay(roster);
    let seed = 17; const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const generated = generateRelayPlan(state, 0, 1, random);
    expect(generated).toHaveLength(9);
    expect(() => applyRelay(state, ['f', 0, 1, generated])).not.toThrow();
    for (const side of [0, 1] as const) {
      const appearances = state.teams[side]!.players.map((_, index) => generated.filter((entry) => entry[side].includes(index)).length);
      expect(Math.max(...appearances) - Math.min(...appearances)).toBeLessThanOrEqual(1);
    }
    const redraw = generateRelayPlan(state, 0, 1, random, { 1: generated[1]!, 8: generated[8]! });
    expect(redraw[1]).toEqual(generated[1]); expect(redraw[8]).toEqual(generated[8]);
  });
  it('拒绝截断、未知格式和非法阵容', () => {
    expect(() => unpackRelay(packRelay(starter).slice(0, -5))).toThrow();
    expect(() => unpackRelay('{"v":2,"p":[]}')).toThrow();
    expect(() => replayRelay([...roster, ['f', 0, 1, Array(9).fill(plan[0])]])).toThrow();
    expect(emptyRelay().fixtures).toHaveLength(0);
  });
});
