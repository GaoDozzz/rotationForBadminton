import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOfflineMode, leaveOfflineMode } from '../../services/runtime-mode';
import { listRelays, resetOfflineRelays } from '../../services/team-relay-api';
import { packRelay, replayRelay, unpackRelay, type Relay } from '../../shared/team-relay';
import { createEvent, listEvents } from '../../services/event-api';
import { parseEventTransfer } from '../../shared/event-transfer';
import { Gender, MatchFormat, RegistrationMode } from '../../shared/contracts';

let homeDefinition: Record<string, any>;
let relayDefinition: Record<string, any>;
let clipboard = '';
const clipboardWrite = vi.fn(async ({ data }: { data: string }) => { clipboard = data; });
const modal = vi.fn(async (_options: any): Promise<{ confirm: boolean }> => ({ confirm: true }));
const fillText = vi.fn();
const toast = vi.fn();
const share = vi.fn().mockResolvedValue({});
const request = vi.fn();
const navigation = vi.fn();
const event = (dataset: Record<string, unknown> = {}, value = '') => ({ currentTarget: { dataset }, detail: { value } });
function mount(definition: Record<string, any>) {
  return { ...definition, data: structuredClone(definition.data), setData(data: Record<string, unknown>, done?: () => void) { Object.assign(this.data, data); done?.(); } } as Record<string, any>;
}
beforeAll(async () => {
  vi.stubGlobal('Page', (definition: Record<string, any>) => { homeDefinition = definition; }); await import('../home/index');
  vi.stubGlobal('Page', (definition: Record<string, any>) => { relayDefinition = definition; }); await import('./index');
  vi.stubGlobal('wx', {
    showModal: modal, showToast: toast, request, navigateTo: navigation, reLaunch: vi.fn(), getStorageSync: vi.fn(),
    setClipboardData: clipboardWrite, getClipboardData: async () => ({ data: clipboard }),
    createCanvasContext: () => ({ scale: vi.fn(), setFillStyle: vi.fn(), fillRect: vi.fn(), setFontSize: vi.fn(), fillText, draw: (_: boolean, render: () => void) => render() }),
    canvasToTempFilePath: ({ success }: any) => success({ tempFilePath: 'relay.png' }), showShareImageMenu: share,
  });
});
beforeEach(() => { leaveOfflineMode(); resetOfflineRelays(); vi.clearAllMocks(); clipboard = ''; });
afterAll(() => { leaveOfflineMode(); resetOfflineRelays(); vi.unstubAllGlobals(); });

async function startFixture() {
  const home = mount(homeDefinition);
  home.useOfflineMode(); expect(isOfflineMode()).toBe(true);
  home.createEvent(); expect(navigation).toHaveBeenCalledWith({ url: '/pages/event-create/index' });
  const page = mount(relayDefinition);
  page.onLoad({ create: '1' }); expect(page.data.fromCreate).toBe(true);
  page.text(event({ field: 'name' }, '离线模拟赛')); await page.create();
  for (const [side, team] of ['绿队', '蓝队'].entries()) {
    page.text(event({ field: 'teamName' }, team)); await page.addTeam();
    page.pick(event({ field: 'teamIndex' }, String(side)));
    for (let i = 0; i < 6; i++) {
      page.text(event({ field: 'playerName' }, team + (i + 1)));
      page.pick(event({ field: 'genderIndex' }, String(i % 2))); await page.addPlayer();
    }
  }
  page.setTab(event({ tab: 'fixtures' })); await page.drawPlan();
  expect(page.data.card.segments).toHaveLength(9);
  const planned = structuredClone(page.data.relay.fixtures[0].plan[8]);
  page.toggleLock(event({ segment: 8 })); await page.redraw();
  expect(page.data.relay.fixtures[0].plan[8]).toEqual(planned);
  await page.start();
  const edit = async (segment: number, a: string, b: string) => {
    page.editScore(event({ segment }));
    page.scoreInput(event({ side: 'a' }, a)); page.scoreInput(event({ side: 'b' }, b)); await page.saveScore();
  };
  const play = () => (page.data.relay as Relay).fixtures[0]!.play!;
  return { home, page, edit, play };
}
describe('百分大战离线页面操作模拟', () => {
  it('创建、锁定重排、纠正当前及历史分数、完赛，按个人榜分享并导入副本', async () => {
    const { home, page, edit, play } = await startFixture();
    await page.point(event({ side: 0 }));
    await edit(0, '0', '0'); expect(play().local).toEqual([0, 0]);
    await edit(0, '20', '1'); expect(play().phase).toBe('change');
    await page.command(event({ command: 'c' }));
    await edit(1, '1', '20'); expect(play().total).toEqual([21, 21]);
    await edit(0, '20', '2'); expect(play().total).toEqual([21, 22]); expect(play().segments).toHaveLength(2);
    await page.command(event({ command: 'c' }));
    await edit(2, '8', '6');
    await edit(1, '1', '19');
    expect(play()).toMatchObject({ current: 1, total: [21, 21], local: [1, 19], phase: 'playing' });
    expect(modal.mock.calls.some(([data]) => String(data.content).includes('后续赛段'))).toBe(true);
    await edit(1, '1', '20'); await page.command(event({ command: 'c' }));
    for (let i = 2; i <= 5; i++) {
      await edit(i, i === 5 ? '19' : '20', i === 5 ? '0' : '1');
      if (i < 5) await page.command(event({ command: 'c' }));
    }
    expect(play()).toMatchObject({ total: [100, 25], phase: 'finished' });
    expect(page.data.card.segments.slice(6).every((item: any) => item.status === '未启用')).toBe(true);
    expect(page.data.rankings.people.reduce((sum: number, row: any) => sum + row.played, 0)).toBe(24);
    page.setTab(event({ tab: 'rankings' })); page.rankMode(event({ mode: 'people' }));
    page.pick(event({ field: 'filterTeam' }, '1')); await page.shareImage();
    const drawn = fillText.mock.calls.map(([label]) => String(label)).join('\n');
    expect(drawn).toContain('个人积分榜'); expect(drawn).toContain('搭档'); expect(drawn).toContain('对手');
    expect(drawn).not.toMatch(/名 · 蓝队/); expect(share).toHaveBeenCalledTimes(1);
    await page.exportText(); expect(clipboard).toContain('{"r":1');
    page.back(); await page.importText();
    expect((await listRelays()).map((item) => item.name)).toContain('离线模拟赛（导入2）');
    expect(page.data.relay.fixtures[0].play.total).toEqual([100, 25]);
    home.restartAndReconnect(); home.confirmOfflineExit(); expect(isOfflineMode()).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
  it('拒绝非法比分与同段同人，并可暂停、替补校验、弃权', async () => {
    const { page, edit, play } = await startFixture();
    await edit(0, '20', '20'); expect(play().local).toEqual([0, 0]); page.closeScore();
    await edit(0, '21', '0'); expect(play().local).toEqual([0, 0]); page.closeScore();
    await edit(0, '10', '4');
    await page.command(event({ command: 'h' }));
    await page.point(event({ side: 0 })); expect(play().local).toEqual([10, 4]);
    page.edit(event({ mode: 'sub' }));
    const first = page.data.lineup[0][0];
    page.editPlayer(event({ side: 0, slot: 1 }, String(first)));
    await page.saveEdit(); expect(play().segments[0]!.substitutions).toHaveLength(0);
    const fixture = page.data.relay.fixtures[0];
    const unavailable = [...fixture.plan[0][0], ...fixture.plan[1][0]];
    const substitute = [0, 1, 2, 3, 4, 5].find((id) => !unavailable.includes(id))!;
    page.editPlayer(event({ side: 0, slot: 1 }, String(substitute))); await page.saveEdit();
    expect(play().segments[0]!.substitutions).toHaveLength(1);
    await page.command(event({ command: 'h' }));
    await edit(0, '12', '4'); expect(play().segments[0]!.substitutions).toHaveLength(1);
    await edit(0, '9', '4'); expect(play().segments[0]!.substitutions).toHaveLength(0);
    expect(modal.mock.calls.some(([data]) => String(data.content).includes('换人记录将清除'))).toBe(true);
    wx.showActionSheet = vi.fn().mockResolvedValue({ tapIndex: 0 });
    await page.command(event({ command: 'end' }));
    expect(play()).toMatchObject({ phase: 'forfeit', total: [9, 4], winner: 1 });
    expect(page.data.rankings.people.every((row: any) => row.played === 0)).toBe(true);
    expect(page.data.rankings.teams[0]).toMatchObject({ name: '蓝队', points: 2, difference: 0 });
  });
  it('通过队员名单修改姓名及性别，重复名称和取消操作保留原数据', async () => {
    const { page, edit, play } = await startFixture();
    const playerIndex = page.data.relay.fixtures[0].plan[0][0][0];
    for (let i = 0; i < 5; i++) {
      await edit(i, '20', '0');
      if (i < 4) await page.command(event({ command: 'c' }));
    }
    const previousScore = [...play().total];
    const standings = page.data.rankings.people.find((row: any) => row.index === 0 && row.playerIndex === playerIndex);
    expect(standings.played).toBeGreaterThan(0);
    page.setTab(event({ tab: 'teams' }));
    page.openPlayer(event({ team: 0, player: playerIndex }));
    expect(page.data.editingPlayer.name).toBe(standings.name);
    page.playerEditName(event({}, '取消的改名')); page.closePlayer();
    expect(page.data.relay.teams[0].players[playerIndex].name).toBe(standings.name);
    page.openPlayer(event({ team: 0, player: playerIndex }));
    page.playerEditName(event({}, '蓝队1')); await page.savePlayer();
    expect(page.data.editingPlayer).not.toBeNull();
    expect(page.data.relay.teams[0].players[playerIndex].name).toBe(standings.name);
    page.playerEditName(event({}, '  修正后的姓名  ')); page.playerEditGender(event({}, '1')); await page.savePlayer();
    expect(page.data.editingPlayer).toBeNull();
    expect(page.data.relay.teams[0].players[playerIndex]).toEqual({ name: '修正后的姓名', gender: 'F' });
    expect(page.data.card?.segments ?? page.data.cards[0].segments).toEqual(expect.arrayContaining([expect.objectContaining({ sides: expect.arrayContaining([expect.stringContaining('修正后的姓名')]) })]));
    expect(play().total).toEqual(previousScore);
    expect(page.data.rankings.people.find((row: any) => row.index === 0 && row.playerIndex === playerIndex)).toMatchObject({ name: '修正后的姓名', played: standings.played, difference: standings.difference });
    expect(replayRelay(unpackRelay(packRelay(page.data.entry.actions))).teams[0]!.players[playerIndex]?.name).toBe('修正后的姓名');
  });
  it('在退出弹窗逐项导出个人赛及团体赛，复制失败和取消均保留数据，显式确认后才清除', async () => {
    const { home } = await startFixture();
    await createEvent({ title: '个人离线对抗', matchFormat: MatchFormat.Singles, registrationMode: RegistrationMode.OrganizerManaged,
      courtCount: 1, scoreTo: 21, rounds: 1, manualParticipants: ['甲方', '乙方'].map((nickname, index) => ({
        localId: String(index), participantNumber: String(index + 1), nickname, gender: Gender.Male,
      })) });
    home.restartAndReconnect(); expect(home.data.offlineExit).toBe('confirm');
    await home.showOfflineExports();
    expect(home.data.exportItems.map((item: any) => item.kind)).toEqual(['event', 'relay']);
    clipboardWrite.mockRejectedValueOnce(new Error('剪贴板暂不可用'));
    await home.copyOfflineExport(); expect(home.data.exportMessage).toContain('导出失败');
    expect(isOfflineMode()).toBe(true); expect(await listEvents()).toHaveLength(1);
    await home.copyOfflineExport(); expect(parseEventTransfer(clipboard).title).toBe('个人离线对抗');
    home.chooseOfflineExport(event({}, '1')); await home.copyOfflineExport();
    expect(replayRelay(unpackRelay(clipboard)).name).toBe('离线模拟赛');
    home.closeOfflineExit(); expect(home.data.offlineExit).toBe('closed');
    expect(isOfflineMode()).toBe(true); expect(await listRelays()).toHaveLength(1);
    home.restartAndReconnect(); await home.showOfflineExports(); home.returnToOfflineExit(); home.confirmOfflineExit();
    expect(isOfflineMode()).toBe(false);
    home.useOfflineMode();
    expect(await listEvents()).toHaveLength(0); expect(await listRelays()).toHaveLength(0);
    home.restartAndReconnect(); await home.showOfflineExports();
    expect(home.data.exportItems).toHaveLength(0); expect(request).not.toHaveBeenCalled();
  });
});
