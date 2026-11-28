export type Side = 0 | 1;
export type Duo = [number, number];
export type Lineup = [Duo, Duo];
export type Score = [number, number];
export type Gender = 'M' | 'F';
export type Team = { name: string; players: { name: string; gender: Gender }[] };
type Step = { side: Side; points: number; lineup: Lineup };
type Segment = { lineup: Lineup; steps: Step[]; substitutions: { lineup: Lineup; at: Score }[]; lastScoreStart?: number };
type Play = { segments: Segment[]; current: number; total: Score; local: Score; phase: 'playing' | 'change' | 'finished' | 'forfeit' | 'cancelled'; paused: boolean; winner?: Side };
export type Fixture = { teams: Duo; plan: Lineup[]; play?: Play; undo?: Play };
export type Relay = { name: string; strict: boolean; teams: Team[]; fixtures: Fixture[] };
/** 短动作码同时用于持久化与紧凑分享。重放同一日志即可还原状态及在场积分，导入无需信任外部提交的积分。 */
export type Action =
  | ['n', string, boolean] | ['t', string] | ['p', number, string, Gender] | ['m', number, number, string, Gender]
  | ['f', number, number, Lineup[]] | ['l', number, number, Lineup] | ['q', number, Lineup[]]
  | ['s', number] | ['g', number, Side] | ['b', number, Score] | ['c', number]
  | ['h', number] | ['x', number, Lineup] | ['u', number]
  | ['w', number, Side] | ['z', number] | ['r', number] | ['e', number, number, Score];
export type RelayLog = Action[];
export const MAX_ACTIONS = 4000;
export const MAX_FIXTURES = 12;
const other = (side: Side): Side => side === 0 ? 1 : 0;
const fail = (message: string): never => { throw new Error(message); };
const check = (condition: unknown, message: string) => { if (!condition) fail(message); };
const integer = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const actionLengths: Record<Action[0], number> = { n: 3, t: 2, p: 4, m: 5, f: 4, q: 3, l: 4, s: 2, g: 3, b: 3, c: 2, h: 2, x: 3, u: 2, w: 3, z: 2, r: 2, e: 4 };
function name(value: string, limit: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) fail('名称长度无效');
  return value.trim();
}
export function emptyRelay(): Relay { return { name: '百分大战', strict: true, teams: [], fixtures: [] }; }
function teamAt(relay: Relay, index: number): Team { return relay.teams[index] ?? fail('队伍不存在'); }
function validateLineup(relay: Relay, fixture: Fixture, lineup: Lineup) {
  check(Array.isArray(lineup) && lineup.length === 2, '双方都要有阵容');
  for (const side of [0, 1] as const) {
    const players = teamAt(relay, fixture.teams[side]).players;
    const duo = lineup[side];
    check(Array.isArray(duo) && duo.length === 2 && duo[0] !== duo[1] && duo.every((id) => integer(id, 0, players.length - 1)), '每队请选择两名不同的本队队员');
  }
}
function overlaps(a: Lineup, b: Lineup) {
  return ([0, 1] as const).some((side) => a[side].some((id) => b[side].includes(id)));
}
function currentLineup(play: Play): Lineup {
  const segment = play.segments[play.current]!;
  return segment.substitutions[segment.substitutions.length - 1]?.lineup ?? segment.lineup;
}
function hadOverlap(segment: Segment, lineup: Lineup) {
  return [segment.lineup, ...segment.substitutions.map((item) => item.lineup)].some((used) => overlaps(used, lineup));
}
function openSegment(fixture: Fixture, play: Play) {
  play.segments.push({ lineup: copy(fixture.plan[play.current]!), steps: [], substitutions: [] });
}
function isLive(play: Play) { return play.phase === 'playing' || play.phase === 'change'; }
function teamBusy(relay: Relay, fixture: Fixture) {
  return relay.fixtures.some((item) => item !== fixture && item.play && isLive(item.play) && item.teams.some((id) => fixture.teams.includes(id)));
}

/** 批量补录只补当前段。仅当给定结果可由合法的末球形成时才接受，避免跨节点或补造后续段。 */
function score(fixture: Fixture, play: Play, additions: Score) {
  check(play.phase === 'playing' && !play.paused, '请恢复比赛或确认换人后再计分');
  check(Array.isArray(additions) && additions.length === 2 && additions.every((value) => integer(value, 0, 20)) && additions[0] + additions[1] > 0, '请输入有效的本段增量');
  const local = play.local.map((points, i) => points + additions[i]!) as Score;
  const total = play.total.map((points, i) => points + additions[i]!) as Score;
  check(local.every((points) => points <= 20) && total.every((points) => points <= 100), '补录不能跨过换人节点或比赛终点');
  const ends = ([0, 1] as const).filter((side) => local[side] === 20 || total[side] === 100);
  check(ends.length < 2 && (ends[0] === undefined || additions[ends[0]] > 0), '双方不能同时触发节点，请按实际终点补录');
  fixture.undo = copy(play);
  const segment = play.segments[play.current]!;
  const steps = segment.steps;
  segment.lastScoreStart = steps.length;
  for (const side of [0, 1] as const) if (additions[side]) steps.push({ side, points: additions[side], lineup: copy(currentLineup(play)) });
  play.local = local; play.total = total;
  const end = ends[0];
  if (end === undefined) return;
  if (total[end] === 100) { play.phase = 'finished'; play.winner = end; return; }
  check(play.current + 1 < fixture.plan.length, '接力段已用完，请纠正比分');
  play.phase = 'change';
}

/** 所有端都通过相同的动作校验推进状态。应用前复制状态，使失败动作无法部分修改当前比赛。 */
export function applyRelay(state: Relay, action: Action): Relay {
  return advanceRelay(copy(state), action);
}
function advanceRelay(relay: Relay, action: Action): Relay {
  check(Array.isArray(action) && Object.prototype.hasOwnProperty.call(actionLengths, action[0]) && action.length === actionLengths[action[0]], '比赛记录格式无效');
  if (action[0] !== 'n' && action[0] !== 't') check(integer(action[1], 0, 12), '比赛或队伍编号无效');
  switch (action[0]) {
    case 'n':
      check(typeof action[2] === 'boolean', '连续上场规则无效');
      check(!relay.fixtures.length || relay.strict === action[2], '排阵后无法修改连续上场规则');
      relay.name = name(action[1], 40); relay.strict = action[2]; return relay;
    case 't': {
      const title = name(action[1], 24);
      check(relay.teams.length < 12 && !relay.teams.some((team) => team.name === title), '队名重复或已达到 12 队上限');
      relay.teams.push({ name: title, players: [] }); return relay;
    }
    case 'p': {
      const team = teamAt(relay, action[1]); const title = name(action[2], 20);
      check(action[3] === 'M' || action[3] === 'F', '请选择性别');
      check(team.players.length < 16 && !relay.teams.some((item) => item.players.some((p) => p.name === title)), '姓名重复或该队已达到 16 人上限，同名可加编号区分');
      team.players.push({ name: title, gender: action[3] }); return relay;
    }
    case 'm': {
      const [, teamIndex, playerIndex, input, gender] = action;
      const team = teamAt(relay, teamIndex);
      check(integer(playerIndex, 0, team.players.length - 1), '队员不存在');
      const title = name(input, 20);
      check(gender === 'M' || gender === 'F', '请选择性别');
      check(!relay.teams.some((item, i) => item.players.some((player, j) =>
        (i !== teamIndex || j !== playerIndex) && player.name === title)), '姓名重复，同名可加编号区分');
      // 阵容和积分引用队伍内的固定位置。只替换该位置的资料，保留历史与备用段归属。
      team.players[playerIndex] = { name: title, gender };
      return relay;
    }
    case 'f': {
      const [a, b, plan] = action.slice(1) as [number, number, Lineup[]];
      teamAt(relay, a); teamAt(relay, b);
      check(a !== b && relay.fixtures.length < MAX_FIXTURES && Array.isArray(plan) && plan.length === 9, '请选择不同队伍并提供 9 段阵容');
      const fixture: Fixture = { teams: [a, b], plan };
      plan.forEach((lineup, index) => {
        validateLineup(relay, fixture, lineup);
        if (relay.strict && index && overlaps(plan[index - 1]!, lineup)) fail('相邻两段不能重复上场');
      });
      relay.fixtures.push(copy(fixture)); return relay;
    }
  }
  const fixture = relay.fixtures[action[1]] ?? fail('对抗场不存在');
  const play = fixture.play;
  if (action[0] === 'q') {
    const plan = action[2];
    check(!play && Array.isArray(plan) && plan.length === 9, '整场重排仅限开赛前，须保留 9 段');
    plan.forEach((lineup, index) => {
      validateLineup(relay, fixture, lineup);
      if (relay.strict && index && overlaps(plan[index - 1]!, lineup)) fail('相邻两段不能重复上场');
    });
    fixture.plan = copy(plan); return relay;
  }
  if (action[0] === 'l') {
    const index = action[2]; const lineup = action[3];
    check(integer(index, 0, 8) && (!play || (isLive(play) && index > play.current)), '只能修改尚未启用的接力段');
    validateLineup(relay, fixture, lineup);
    const previous = fixture.plan[index - 1];
    const current = play && index === play.current + 1 ? play.segments[play.current] : undefined;
    const next = fixture.plan[index + 1];
    if (relay.strict && ((current ? hadOverlap(current, lineup) : previous && overlaps(previous, lineup)) || (next && overlaps(next, lineup)))) fail('与相邻段阵容冲突，请先调整其他段');
    fixture.plan[index] = copy(lineup); return relay;
  }
  if (action[0] === 's') {
    check(!play, '该场已开始');
    check(!teamBusy(relay, fixture), '其中一支队伍还有未结束的对抗');
    const initial: Play = { segments: [], current: 0, total: [0, 0], local: [0, 0], phase: 'playing', paused: false };
    fixture.play = initial; openSegment(fixture, initial); return relay;
  }
  if (!play) return fail('请先开始该场比赛');
  switch (action[0]) {
    case 'e': {
      const [, , index, target] = action;
      check(play.phase !== 'forfeit' && play.phase !== 'cancelled', '弃权或取消的场次不能改分');
      check(integer(index, 0, play.current), '只能修改已启用的赛段');
      check(Array.isArray(target) && target.length === 2 && target.every((value) => integer(value, 0, 20)), '各队本段比分须为 0～20 的整数');
      const original = copy(play);
      play.current = index; play.segments.length = index + 1;
      const segment = play.segments[index]!;
      const checkpoint = segment.substitutions[segment.substitutions.length - 1]?.at ?? [0, 0];
      // 尽量保留既有换人时间点。目标比分早于最后一次换人时，整段按初始阵容重新计分。
      const preserve = target.every((value, side) => value >= checkpoint[side]!);
      if (!preserve) segment.substitutions = [];
      const retained = preserve ? checkpoint : [0, 0];
      const sum: Score = [0, 0];
      segment.steps = segment.steps.filter((step) => {
        if (sum[step.side] + step.points > retained[step.side]!) return false;
        sum[step.side] += step.points; return true;
      });
      delete segment.lastScoreStart;
      play.total = [0, 0];
      play.segments.forEach((item) => item.steps.forEach((step) => { play.total[step.side] += step.points; }));
      play.local = [sum[0], sum[1]];
      play.phase = 'playing'; play.paused = false; delete play.winner;
      const additions: Score = [target[0] - sum[0], target[1] - sum[1]];
      if (additions[0] || additions[1]) score(fixture, play, additions);
      // 改动历史段后，后续记录能按新累计分合法衔接就保留，遇到断点才停止。
      for (const following of original.segments.slice(index + 1)) {
        if ((play as Play).phase !== 'change') break;
        const local: Score = [0, 0];
        following.steps.forEach((step) => { local[step.side] += step.points; });
        const total: Score = [play.total[0] + local[0], play.total[1] + local[1]];
        const ends = ([0, 1] as const).filter((side) => local[side] === 20 || total[side] === 100);
        if (total.some((value) => value > 100) || ends.length > 1) break;
        const beforeLast: Score = [...play.total];
        if (following.lastScoreStart !== undefined) following.steps.slice(0, following.lastScoreStart).forEach((step) => { beforeLast[step.side] += step.points; });
        if (beforeLast.some((value) => value >= 100) || following.substitutions.some((swap) => swap.at.some((points, side) => points + play.total[side]! >= 100))) break;
        play.current++; play.segments.push(following); play.local = local; play.total = total;
        const end = ends[0];
        if (end !== undefined && total[end] === 100) {
          play.phase = 'finished'; play.winner = end;
        } else {
          play.phase = end === undefined ? 'playing' : 'change';
        }
      }
      if (isLive(play)) play.paused = original.paused;
      if (isLive(play)) check(!teamBusy(relay, fixture), '有其他对抗正在使用本场队伍，无法恢复比赛');
      // 撤销须返回改分前的完整记录，而不是改分过程中建立的临时状态。
      fixture.undo = copy(original);
      break;
    }
    case 'g': {
      const side = action[2]; check(side === 0 || side === 1, '得分队伍无效');
      const additions: Score = [0, 0]; additions[side] = 1; score(fixture, play, additions); break;
    }
    case 'b': {
      const target = action[2];
      check(Array.isArray(target) && target.length === 2 && target.every((value) => integer(value, 0, 20)), '补录比分无效');
      score(fixture, play, [target[0] - play.local[0], target[1] - play.local[1]]); break;
    }
    case 'c':
      check(play.phase === 'change' && !play.paused, '请先恢复比赛或等待换人节点');
      play.current++; play.local = [0, 0]; play.phase = 'playing'; openSegment(fixture, play); break;
    case 'h':
      check(isLive(play), '该场已结束'); play.paused = !play.paused; break;
    case 'x': {
      check(play.phase === 'playing' && play.paused, '段内换人前须暂停比赛');
      validateLineup(relay, fixture, action[2]);
      const previous = play.segments[play.current - 1];
      const next = fixture.plan[play.current + 1];
      if (relay.strict && ((previous && hadOverlap(previous, action[2])) || (next && overlaps(next, action[2])))) fail('替补与相邻段阵容冲突，请选其他队员或先调整备用段');
      play.segments[play.current]!.substitutions.push({ lineup: copy(action[2]), at: [...play.local] }); break;
    }
    case 'u':
      check(play.phase !== 'forfeit' && play.phase !== 'cancelled', '弃权或取消后不能撤销计分');
      fixture.play = fixture.undo ?? fail('没有可撤销的计分');
      if (isLive(fixture.play)) check(!teamBusy(relay, fixture), '有其他对抗正在使用本场队伍，无法恢复比赛');
      // 保留其他场次和阵容修改，只恢复本场计分及换人状态。
      delete fixture.undo; break;
    case 'r': {
      check(play.current > 0 && play.phase !== 'forfeit' && play.phase !== 'cancelled', '无法回退到上一段');
      check(!teamBusy(relay, fixture), '有其他对抗正在使用本场队伍，无法恢复比赛');
      const previous = play.segments[play.current - 1]!;
      // 回退到上一段触发换人的那笔计分之前，之后整段的得分和换人一并清除。
      check(previous.lastScoreStart !== undefined, '没有上一段的计分记录');
      previous.steps.length = previous.lastScoreStart!;
      play.current--; play.segments.length = play.current + 1;
      play.local = [0, 0]; play.total = [0, 0];
      play.segments.forEach((segment, index) => segment.steps.forEach((step) => {
        play.total[step.side] += step.points;
        if (index === play.current) play.local[step.side] += step.points;
      }));
      play.phase = 'playing'; play.paused = false; delete play.winner; delete fixture.undo;
      break;
    }
    case 'w':
      check(isLive(play) && (action[2] === 0 || action[2] === 1), '弃权队伍无效');
      play.phase = 'forfeit'; play.winner = other(action[2]); break;
    case 'z': check(isLive(play), '该场已结束'); play.phase = 'cancelled'; break;
    default: fail('不支持的比赛操作');
  }
  return relay;
}

function replayActions(actions: RelayLog): Relay {
  // 撤销仅还原本场上一份已保存的比分快照，其他对抗场的日志仍可继续重放。
  let state = emptyRelay();
  for (const action of actions) state = advanceRelay(state, action);
  return state;
}
export function replayRelay(actions: RelayLog): Relay {
  check(Array.isArray(actions) && actions.length <= MAX_ACTIONS, '比赛记录过长或格式无效');
  return replayActions(actions);
}
export function packRelay(actions: RelayLog): string { replayRelay(actions); return JSON.stringify({ r: 1, a: actions }); }
export function unpackRelay(text: string): RelayLog {
  check(typeof text === 'string' && text.length <= 180000, '导入文字过长');
  const value = JSON.parse(text);
  check(value?.r === 1 && Array.isArray(value.a) && value.a[0]?.[0] === 'n', '请粘贴百分大战完整导出数据');
  replayRelay(value.a); return value.a;
}
function kind(team: Team, duo: Duo) {
  const a = team.players[duo[0]]!.gender;
  const b = team.players[duo[1]]!.gender;
  return a === b ? a : 'X';
}
export function relayType(team: Team, duo: Duo) { return { M: '男双', F: '女双', X: '混双' }[kind(team, duo)]; }

/** 多次尝试合法的 9 段组合，以预计出场差距、双打类型重复和同类对抗作为比较依据。 */
export function generateRelayPlan(relay: Relay, teamA: number, teamB: number, random = Math.random, locked: Readonly<Record<number, Lineup>> = {}): Lineup[] {
  check(teamA !== teamB, '请选择两支不同队伍');
  const teams = [teamAt(relay, teamA), teamAt(relay, teamB)] as const;
  const duos = teams.map((team) => team.players.flatMap((_, a) => team.players.flatMap((__, b): Duo[] => a < b ? [[a, b]] : [])));
  check(teams.every((team) => team.players.length >= (relay.strict ? 4 : 2)), relay.strict ? '禁止连续上场时，每队至少 4 人' : '每队至少 2 人');
  const base = teams.map((team) => team.players.map(() => 0));
  for (const fixture of relay.fixtures) for (const side of [0, 1] as const) {
    const index = [teamA, teamB].indexOf(fixture.teams[side]);
    if (index < 0) continue;
    const played = fixture.play;
    const used = played && !isLive(played) ? played.segments.filter((segment) => segment.steps.length).map((segment) => [...new Set(segment.steps.flatMap((step) => step.lineup[side]))]) : fixture.plan.map((lineup) => lineup[side]);
    for (const ids of used) for (const id of ids) base[index]![id] = (base[index]![id] ?? 0) + 1;
  }
  let best: Lineup[] = []; let bestCost = Infinity;
  for (let attempt = 0; attempt < 24; attempt++) {
    const plan: Lineup[] = []; const counts = base.map((row) => [...row]);
    const types = new Map<string, number>(); const partners = new Map<string, number>();
    let cost = 0;
    for (let segment = 0; segment < 9; segment++) {
      const previous = plan[segment - 1];
      const nextLocked = locked[segment + 1];
      const options = ([0, 1] as const).map((side) => {
        const pool = locked[segment] ? [locked[segment]![side]] : duos[side]!;
        return pool.filter((duo) => !relay.strict || ![previous, nextLocked].some((lineup) => lineup && duo.some((id) => lineup[side].includes(id))))
          .map((duo) => {
            const key = kind(teams[side], duo);
            return { duo, key, value: duo.reduce((sum, id) => sum + counts[side]![id]! * 10, 0)
              + (types.get(side + key) ?? 0) * 5 + (partners.get(side + ':' + duo.join(',')) ?? 0) * 3 + random() * 12 };
          }).sort((a, b) => a.value - b.value).slice(0, 24);
      });
      let choice: Lineup | undefined; let lowest = Infinity;
      for (const a of options[0]!) for (const b of options[1]!) {
        const value = a.value + b.value + (a.key === b.key ? 0 : 12);
        if (value < lowest) { lowest = value; choice = [a.duo, b.duo]; }
      }
      if (!choice) { plan.length = 0; break; }
      plan.push(choice);
      for (const side of [0, 1] as const) {
        for (const id of choice[side]) { cost += counts[side]![id]! * 10; counts[side]![id]!++; }
        const key = side + kind(teams[side], choice[side]);
        cost += (types.get(key) ?? 0) * 5; types.set(key, (types.get(key) ?? 0) + 1);
        const pair = side + ':' + choice[side].join(',');
        cost += (partners.get(pair) ?? 0) * 3; partners.set(pair, (partners.get(pair) ?? 0) + 1);
      }
      if (kind(teams[0], choice[0]) !== kind(teams[1], choice[1])) cost += 12;
    }
    if (plan.length === 9 && cost < bestCost) { bestCost = cost; best = plan; }
  }
  if (!best.length) return fail('无法排出合法阵容，请检查队员人数或解除部分锁定');
  return best;
}
export function relayRankings(relay: Relay) {
  const teams = relay.teams.map((team, index) => ({ index, name: team.name, played: 0, wins: 0, losses: 0, points: 0, scored: 0, conceded: 0, difference: 0 }));
  const people = relay.teams.map((team, index) => team.players.map((player, playerIndex) => ({ index, playerIndex, team: team.name, name: player.name, played: 0, difference: 0, average: 0 })));
  for (const fixture of relay.fixtures) {
    const play = fixture.play;
    if (!play || play.winner === undefined || !['finished', 'forfeit'].includes(play.phase)) continue;
    for (const side of [0, 1] as const) {
      const row = teams[fixture.teams[side]]!;
      row.played++;
      if (play.winner === side) { row.wins++; row.points += 2; } else row.losses++;
      if (play.phase !== 'finished') continue;
      row.scored += play.total[side]; row.conceded += play.total[other(side)]; row.difference = row.scored - row.conceded;
      for (const segment of play.segments) {
        const appeared = new Set<number>();
        for (const step of segment.steps) for (const id of step.lineup[side]) {
          const player = people[row.index]![id]!;
          player.difference += step.side === side ? step.points : -step.points;
          appeared.add(id);
        }
        for (const id of appeared) people[row.index]![id]!.played++;
      }
    }
  }
  return {
    teams: teams.sort((a, b) => b.points - a.points || b.difference - a.difference),
    people: people.flat().map((p) => ({ ...p, average: p.played ? Math.round(p.difference * 100 / p.played) / 100 : 0 }))
      .sort((a, b) => Number(b.played > 0) - Number(a.played > 0) || b.difference - a.difference || b.average - a.average),
  };
}
