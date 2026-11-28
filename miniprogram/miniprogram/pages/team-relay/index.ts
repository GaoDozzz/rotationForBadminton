import { claimRelayScorer, createRelay, getRelay, listRelays, updateRelay, type RelayEntry } from '../../services/team-relay-api';
import { isOfflineMode } from '../../services/runtime-mode';
import { sharePersonalRelayPoster, shareRelayPoster } from '../../services/team-relay-poster';
import { copyShareText } from '../../services/share-service';
import { applyRelay, emptyRelay, generateRelayPlan, packRelay, relayRankings, relayType, replayRelay, unpackRelay, type Action, type Gender, type Lineup, type Relay, type Score, type Side } from '../../shared/team-relay';

type Touch = WechatMiniprogram.TouchEvent;
type Input = WechatMiniprogram.Input;
type Picker = WechatMiniprogram.CustomEvent<{ value: string }>;
type Tab = 'teams' | 'fixtures' | 'rankings';
const key = () => Date.now().toString(36) + Math.random().toString(36).slice(2);
function message(error: unknown) { void wx.showToast({ title: error instanceof Error ? error.message : '操作失败，请重试', icon: 'none' }); }
function labels(relay: Relay, index: number) {
  const fixture = relay.fixtures[index]!;
  const teams = fixture.teams.map((id) => relay.teams[id]!);
  const play = fixture.play;
  const terminal = play && ['finished', 'forfeit', 'cancelled'].includes(play.phase);
  const title = teams.map((team) => team.name).join(' vs ');
  return {
    index, title, terminal, started: !!play,
    status: !play ? '待开赛' : play.phase === 'cancelled' ? '已取消' : play.winner !== undefined ? teams[play.winner]!.name + (play.phase === 'forfeit' ? '（弃权胜）' : '胜') : play.paused ? '已暂停' : play.phase === 'change' ? '待换人' : '比赛中',
    total: play?.total.join(':') ?? '0:0',
    counts: teams.map((team, side) => team.name + ' · ' + team.players.map((p, id) => p.name + ' ' + fixture.plan.filter((lineup) => lineup[side]!.includes(id)).length + ' 段').join('，')),
    segments: fixture.plan.map((lineup, j) => {
      const segment = play?.segments[j];
      const played = segment?.lineup ?? lineup;
      const latest = segment?.substitutions[segment.substitutions.length - 1]?.lineup ?? played;
      const sides = teams.map((team, i) => latest[i]!.map((id) => team.players[id]!.name).join(' / '));
      const types = teams.map((team, i) => relayType(team, latest[i]!));
      const points = [0, 0];
      const before = [0, 0];
      segment?.steps.forEach((step) => { points[step.side]! += step.points; });
      play?.segments.slice(0, j).forEach((prior) => prior.steps.forEach((step) => { before[step.side]! += step.points; }));
      const after = before.map((value, side) => value + points[side]!);
      return { j, sides, types, points: points.join(':'), scoreValues: points, cumulative: segment ? before.join(':') + ' → ' + after.join(':') : '',
        scoreEditable: !!segment && play?.phase !== 'cancelled' && play?.phase !== 'forfeit',
        status: segment ? j === play!.current && !terminal ? '当前段' : '已启用' : terminal ? '未启用' : j >= 5 ? '备用' : '待赛',
        editable: !terminal && (!play || j > play.current),
        replacements: segment?.substitutions.map((item) => item.at.join(':') + ' 换人 · ' + teams.map((team, side) => item.lineup[side]!.map((id) => team.players[id]!.name).join(' / ')).join(' vs ')) ?? [],
      };
    }),
    warning: teams.some((team, side) => {
      const counts = team.players.map((_, id) => fixture.plan.filter((lineup) => lineup[side]!.includes(id)).length);
      return Math.max(...counts) - Math.min(...counts) > 1;
    }) || fixture.plan.some((lineup) => relayType(teams[0]!, lineup[0]) !== relayType(teams[1]!, lineup[1])),
    play, undo: !!fixture.undo && play?.phase !== 'forfeit' && play?.phase !== 'cancelled',
  };
}
interface Data {
  entries: { id: string; name: string }[]; entry?: RelayEntry; relay: Relay; tab: Tab; busy: boolean; creating: boolean;
  name: string; strict: boolean; draftKey: string; teamName: string; playerName: string; genderIndex: number;
  teamIndex: number; a: number; b: number; teamNames: string[]; fixtureIndex: number;
  cards: ReturnType<typeof labels>[]; card?: ReturnType<typeof labels>;
  rankMode: 'teams' | 'people'; filterTeam: number; filterNames: string[]; rankings: ReturnType<typeof relayRankings>;
  lineup?: Lineup; lineupNames: string[][]; editSegment: number; editMode: 'plan' | 'sub';
  locked: Record<number, boolean>;
  scoreSegment: number; scoreA: string; scoreB: string;
  editingPlayer: { team: number; index: number; name: string; genderIndex: number } | null;
  canvasWidth: number; canvasHeight: number; offline: boolean; fromCreate: boolean;
}
interface Methods {
  refresh(): Promise<void>; display(entry: RelayEntry): void; save(action: Action): Promise<boolean>; newRelay(): void; create(): Promise<void>;
  open(e: Touch): Promise<void>; back(): void; importText(): Promise<void>; exportText(): Promise<void>; shareImage(): Promise<void>;
  text(e: Input): void; toggleStrict(e: WechatMiniprogram.CustomEvent<{value:boolean}>): void; setTab(e: Touch): void; pick(e: Picker): void;
  addTeam(): Promise<void>; addPlayer(): Promise<void>; drawPlan(): Promise<void>; openFixture(e: Touch): void; backToFixtures(): void;
  start(): Promise<void>; point(e: Touch): Promise<void>; command(e: Touch): Promise<void>;
  editScore(e: Touch): void; scoreInput(e: Input): void; closeScore(): void; saveScore(): Promise<void>;
  openPlayer(e: Touch): void; playerEditName(e: Input): void; playerEditGender(e: Picker): void; closePlayer(): void; savePlayer(): Promise<void>;
  edit(e: Touch): void; closeEdit(): void; editPlayer(e: Picker): void; saveEdit(): Promise<void>; rankMode(e: Touch): void;
  toggleLock(e: Touch): void; redraw(): Promise<void>;
  claim(): Promise<void>;
}
Page<Data, Methods>({
  data: { entries: [], relay: emptyRelay(), tab: 'teams', busy: false, creating: false, name: '', strict: true, draftKey: '',
    teamName: '', playerName: '', genderIndex: 0, teamIndex: 0, a: 0, b: 1, teamNames: [], fixtureIndex: -1, cards: [],
    rankMode: 'teams', filterTeam: 0, filterNames: [], rankings: relayRankings(emptyRelay()), lineupNames: [], editSegment: -1,
    editMode: 'plan', locked: {}, scoreSegment: -1, scoreA: '', scoreB: '', editingPlayer: null, canvasWidth: 520, canvasHeight: 100, offline: false, fromCreate: false },
  onLoad(query) { this.setData({ offline: isOfflineMode(), fromCreate: !!query.create }); if (query.create) this.newRelay(); void this.refresh(); },
  async refresh() {
    try {
      this.setData({entries: await listRelays()});
      if (this.data.entry) this.display(await getRelay(this.data.entry.id));
    } catch (error) { message(error); }
  },
  display(entry) {
    const relay = replayRelay(entry.actions);
    const cards = relay.fixtures.map((_, index) => labels(relay, index));
    const rankings = relayRankings(relay);
    if (this.data.filterTeam > 0) rankings.people = rankings.people.filter((row) => row.index === this.data.filterTeam - 1);
    const teamNames = relay.teams.map((team) => team.name);
    this.setData({ entry, relay, cards, card: cards[this.data.fixtureIndex], rankings, teamNames, filterNames: ['全部队伍', ...teamNames] });
  },
  async save(action) {
    if (!this.data.entry || this.data.busy) return false;
    this.setData({ busy: true });
    try { this.display(await updateRelay(this.data.entry, action)); return true; }
    catch (error) { message(error); return false; } finally { this.setData({ busy: false }); }
  },
  newRelay() { this.setData({ creating: true, strict: true, name: '', draftKey: key() }); },
  async create() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      this.display(await createRelay([['n', this.data.name, this.data.strict]], this.data.draftKey));
      this.setData({ creating: false, tab: 'teams' });
    } catch (error) { message(error); } finally { this.setData({ busy: false }); }
  },
  async open(e) {
    if (this.data.busy) return;
    this.setData({ busy: true, fixtureIndex: -1, tab: 'fixtures' });
    try { this.display(await getRelay(String(e.currentTarget.dataset.id))); }
    catch (error) { message(error); } finally { this.setData({ busy: false }); }
  },
  back() {
    if (this.data.busy) return;
    this.setData({ entry: null as unknown as RelayEntry, creating: false, fixtureIndex: -1, teamIndex: 0, filterTeam: 0, a: 0, b: 1, tab: 'teams' }); void this.refresh();
  },
  async importText() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      const actions = unpackRelay((await wx.getClipboardData()).data);
      const state = replayRelay(actions);
      const existing = await listRelays();
      let title = state.name;
      for (let suffix = 2; existing.some((item) => item.name === title); suffix++) title = state.name.slice(0, 30) + '（导入' + suffix + '）';
      const answer = await wx.showModal({ title: '导入百分大战', content: `${title} · ${state.teams.length} 队 · ${state.fixtures.length} 场。导入为独立活动？` });
      if (!answer.confirm) return;
      const entry = await createRelay(title === state.name ? actions : [...actions, ['n', title, state.strict]], key());
      this.setData({ creating: false, tab: 'fixtures' }); this.display(entry);
    } catch (error) { message(error); } finally { this.setData({ busy: false }); }
  },
  async exportText() {
    try { if (this.data.entry) await copyShareText(packRelay(this.data.entry.actions)); } catch (error) { message(error); }
  },
  async shareImage() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try {
      const page = this as unknown as WechatMiniprogram.Component.TrivialInstance;
      if (this.data.tab === 'rankings' && this.data.rankMode === 'people') await sharePersonalRelayPoster(page, this.data.relay, this.data.filterTeam - 1);
      else await shareRelayPoster(page, this.data.relay);
    } catch (error) { message(error); }
    finally { this.setData({ busy: false }); }
  },
  text(e) {
    const field = String(e.currentTarget.dataset.field);
    if (['name', 'teamName', 'playerName'].includes(field)) this.setData({ [field]: e.detail.value });
  },
  toggleStrict(e) { this.setData({ strict: e.detail.value }); },
  setTab(e) { this.setData({ tab: e.currentTarget.dataset.tab as Tab, fixtureIndex: -1 }); },
  pick(e) {
    const field = String(e.currentTarget.dataset.field);
    if (!['teamIndex', 'genderIndex', 'a', 'b', 'filterTeam'].includes(field)) return;
    this.setData({ [field]: Number(e.detail.value) });
    if (field === 'filterTeam' && this.data.entry) this.display(this.data.entry);
  },
  async addTeam() { if (await this.save(['t', this.data.teamName])) this.setData({ teamName: '' }); },
  async addPlayer() {
    const gender: Gender = this.data.genderIndex === 0 ? 'M' : 'F';
    if (await this.save(['p', this.data.teamIndex, this.data.playerName, gender])) this.setData({ playerName: '' });
  },
  openPlayer(e) {
    const team = Number(e.currentTarget.dataset.team);
    const index = Number(e.currentTarget.dataset.player);
    const player = this.data.relay.teams[team]?.players[index];
    if (!this.data.busy && player) this.setData({ editingPlayer: { team, index, name: player.name, genderIndex: player.gender === 'M' ? 0 : 1 } });
  },
  playerEditName(e) {
    const editing = this.data.editingPlayer;
    if (editing) this.setData({ editingPlayer: { ...editing, name: e.detail.value } });
  },
  playerEditGender(e) {
    const editing = this.data.editingPlayer;
    if (editing) this.setData({ editingPlayer: { ...editing, genderIndex: Number(e.detail.value) } });
  },
  closePlayer() { if (!this.data.busy) this.setData({ editingPlayer: null }); },
  async savePlayer() {
    const editing = this.data.editingPlayer;
    if (!editing || this.data.busy) return;
    const title = editing.name.trim();
    const gender: Gender = editing.genderIndex === 0 ? 'M' : 'F';
    const current = this.data.relay.teams[editing.team]?.players[editing.index];
    if (!current) return;
    if (current.name === title && current.gender === gender) { this.closePlayer(); return; }
    if (await this.save(['m', editing.team, editing.index, title, gender])) this.closePlayer();
  },
  async drawPlan() {
    if (this.data.busy || !this.data.entry) return;
    try {
      const { relay, a, b } = this.data;
      const plan = generateRelayPlan(relay, a, b);
      if (await this.save(['f', a, b, plan])) {
        const index = this.data.relay.fixtures.length - 1;
        this.setData({ fixtureIndex: index, card: this.data.cards[index], locked: {} });
      }
    } catch (error) { message(error); }
  },
  openFixture(e) { const index = Number(e.currentTarget.dataset.index); this.setData({ fixtureIndex: index, card: this.data.cards[index], locked: {} }); },
  toggleLock(e) {
    const index = Number(e.currentTarget.dataset.segment);
    this.setData({ locked: { ...this.data.locked, [index]: !this.data.locked[index] } });
  },
  async redraw() {
    if (this.data.busy) return;
    const { relay, fixtureIndex, locked } = this.data;
    const fixture = relay.fixtures[fixtureIndex];
    if (!fixture || fixture.play) return;
    const keep: Record<number, Lineup> = {};
    fixture.plan.forEach((lineup, index) => { if (locked[index]) keep[index] = lineup; });
    try {
      const others = relay.fixtures.filter((_, index) => index !== fixtureIndex);
      const plan = generateRelayPlan({ ...relay, fixtures: others }, ...fixture.teams, Math.random, keep);
      await this.save(['q', fixtureIndex, plan]);
    } catch (error) { message(error); }
  },
  backToFixtures() { this.setData({ fixtureIndex: -1 }); },
  async start() {
    const result = await wx.showModal({ title: '开始本场对抗', content: '每段先到 20 分换人，全场先到 100 分获胜。' });
    if (result.confirm) await this.save(['s', this.data.fixtureIndex]);
  },
  async claim() {
    if (this.data.busy || !this.data.entry) return;
    this.setData({ busy: true });
    try {
      const result = await wx.showModal({ title: '接管计分', content: '接管后，本活动的计分由这台设备负责。' });
      if (!result.confirm) return;
      const entry = await getRelay(this.data.entry.id);
      this.display(await claimRelayScorer(entry));
      void wx.showToast({ title: '已接管计分', icon: 'success' });
    } catch (error) { message(error); } finally { this.setData({ busy: false }); }
  },
  async point(e) { await this.save(['g', this.data.fixtureIndex, Number(e.currentTarget.dataset.side) as Side]); },
  async command(e) {
    const intent = e.currentTarget.dataset.command;
    const index = this.data.fixtureIndex;
    if (intent === 'c' || intent === 'h') { await this.save([intent, index]); return; }
    if (intent === 'u') {
      const previous = this.data.relay.fixtures[index]?.undo;
      if (!previous) return;
      const result = await wx.showModal({ title: '撤销最近一次计分', content: `将恢复到第 ${previous.current + 1} 段、全场 ${previous.total.join(':')}。该次计分后发生的换人也将回退。` });
      if (result.confirm) await this.save(['u', index]); return;
    }
    if (intent === 'r') {
      const play = this.data.relay.fixtures[index]?.play;
      const previous = play && play.segments[play.current - 1];
      if (!play || !previous) return;
      const start = [0, 0];
      previous.steps.slice(0, previous.lastScoreStart).forEach((step) => { start[step.side]! += step.points; });
      const result = await wx.showModal({ title: '回退到上段换人前',
        content: `将撤销第 ${play.current + 1} 段的计分和换人，并恢复第 ${play.current} 段至 ${start.join(':')}。确定继续？` });
      if (result.confirm) await this.save(['r', index]); return;
    }
    if (intent === 'end') {
      try {
        const { tapIndex } = await wx.showActionSheet({ itemList: ['A 队弃权', 'B 队弃权', '取消本场'] });
        const result = await wx.showModal({ title: '确认结束本场', content: '实打比分会保留，请确认结果。' });
        if (result.confirm) await this.save(tapIndex === 2 ? ['z', index] : ['w', index, tapIndex as Side]);
      } catch { /* 用户取消 */ }
    }
  },
  editScore(e) {
    const index = Number(e.currentTarget.dataset.segment);
    const segment = this.data.card?.segments[index];
    if (!segment?.scoreEditable || this.data.busy) return;
    this.setData({ scoreSegment: index, scoreA: String(segment.scoreValues[0]), scoreB: String(segment.scoreValues[1]) });
  },
  scoreInput(e) {
    if (e.currentTarget.dataset.side === 'a') this.setData({ scoreA: e.detail.value });
    else this.setData({ scoreB: e.detail.value });
  },
  closeScore() { this.setData({ scoreSegment: -1 }); },
  async saveScore() {
    const { relay, fixtureIndex, scoreSegment, scoreA, scoreB, busy } = this.data;
    if (busy || scoreSegment < 0) return;
    if (![scoreA, scoreB].every((value) => /^\d{1,2}$/.test(value))) { message(new Error('请输入两队的本段比分')); return; }
    const score: Score = [Number(scoreA), Number(scoreB)];
    const old = this.data.card?.segments[scoreSegment]?.scoreValues;
    if (score[0] === old?.[0] && score[1] === old?.[1]) { this.closeScore(); return; }
    const action: Action = ['e', fixtureIndex, scoreSegment, score];
    try {
      const fixture = relay.fixtures[fixtureIndex]!;
      const next = applyRelay(relay, action).fixtures[fixtureIndex]!.play!;
      const removed = fixture.play!.segments.length - next.segments.length;
      const removedSwaps = (fixture.play!.segments[scoreSegment]?.substitutions.length ?? 0) - (next.segments[scoreSegment]?.substitutions.length ?? 0);
      if (removed || removedSwaps || fixture.play!.phase === 'finished') {
        const extra = [removed ? `有 ${removed} 个后续赛段无法衔接，将回退为待赛` : '', removedSwaps ? '本段换人记录将清除，并按初始阵容统计' : ''].filter(Boolean);
        const result = await wx.showModal({ title: '确认修改比分', content: [`修改后全场累计 ${next.total.join(':')}`, ...extra].join('。') + '。' });
        if (!result.confirm) return;
      }
      if (await this.save(action)) this.closeScore();
    } catch (error) { message(error); }
  },
  edit(e) {
    const fixture = this.data.relay.fixtures[this.data.fixtureIndex]!;
    const sub = e.currentTarget.dataset.mode === 'sub';
    const segment = sub ? fixture.play!.current : Number(e.currentTarget.dataset.segment);
    const record = fixture.play?.segments[segment];
    const lineup = sub ? record?.substitutions[record.substitutions.length - 1]?.lineup ?? record!.lineup : fixture.plan[segment]!;
    this.setData({ lineup: [[...lineup[0]], [...lineup[1]]], editSegment: segment, editMode: sub ? 'sub' : 'plan',
      lineupNames: fixture.teams.map((id) => this.data.relay.teams[id]!.players.map((p) => p.name)) });
  },
  closeEdit() { this.setData({ editSegment: -1 }); },
  editPlayer(e) {
    const lineup = this.data.lineup;
    if (!lineup) return;
    lineup[Number(e.currentTarget.dataset.side) as Side][Number(e.currentTarget.dataset.slot) as Side] = Number(e.detail.value);
    this.setData({ lineup });
  },
  async saveEdit() {
    if (!this.data.lineup) return;
    const action: Action = this.data.editMode === 'sub' ? ['x', this.data.fixtureIndex, this.data.lineup] : ['l', this.data.fixtureIndex, this.data.editSegment, this.data.lineup];
    if (await this.save(action)) this.closeEdit();
  },
  rankMode(e) { this.setData({ rankMode: e.currentTarget.dataset.mode as 'teams' | 'people' }); },
});
