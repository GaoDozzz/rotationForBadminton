import { afterEach, describe, expect, it, vi } from 'vitest';
import { shareRelayPoster } from './team-relay-poster';
import { replayRelay, type Action, type Lineup } from '../shared/team-relay';
afterEach(() => vi.unstubAllGlobals());

describe('百分大战完整对阵图', () => {
  it('12 场 108 段全部进入单张图片，并调用原生分享', async () => {
    const actions: Action[] = [['n', '俱乐部百分大战', false], ['t', '青队'], ['t', '蓝队']];
    for (const side of [0, 1]) for (const index of [0, 1]) actions.push(['p', side, '测试选手'.repeat(4) + side + index, 'M']);
    for (let i = 0; i < 12; i++) actions.push(['f', 0, 1, Array.from({ length: 9 }, (): Lineup => [[0, 1], [0, 1]])]);
    const text = vi.fn(); const share = vi.fn().mockResolvedValue({});
    const capture = vi.fn((options) => options.success({ tempFilePath: 'relay.png' }));
    vi.stubGlobal('wx', {
      createCanvasContext: () => ({ scale: vi.fn(), setFillStyle: vi.fn(), fillRect: vi.fn(), setFontSize: vi.fn(), fillText: text, draw: (_: boolean, render: () => void) => render() }),
      canvasToTempFilePath: capture, showShareImageMenu: share,
    });
    const page = { setData: (_: unknown, done: () => void) => done() } as unknown as WechatMiniprogram.Component.TrivialInstance;
    await shareRelayPoster(page, replayRelay(actions));
    expect(text.mock.calls.filter(([label]) => /^第 \d 段/u.test(label))).toHaveLength(108);
    expect(text.mock.calls.some(([label]) => String(label).includes('第 12 场'))).toBe(true);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0]![0].height).toBeLessThanOrEqual(7900);
    expect(share).toHaveBeenCalledWith({ path: 'relay.png', needShowEntrance: false });
  });
});
