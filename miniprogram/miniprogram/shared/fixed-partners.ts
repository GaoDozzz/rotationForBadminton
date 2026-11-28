/** 固定关系使用球局内编号，不携带账户或数据库身份，便于草稿和分享副本还原。 */
export type FixedPairs = string[][];
export interface PairPlayer { participantNumber: string; gender: string; status?: string; }
export interface PairMatch { roundNumber: number; courtNumber: number; teamAPlayerIds: string[]; teamBPlayerIds: string[]; }
export function validateFixedPairs(format: string, players: readonly PairPlayer[], pairs: unknown): asserts pairs is FixedPairs {
  if (!Array.isArray(pairs) || pairs.length > 32) throw new Error('固定搭子配置无效');
  if (format === 'SINGLES' && pairs.length) throw new Error('单打不能设置固定搭子');
  const roster = new Map(players.map((p) => [p.participantNumber, p])); const used = new Set<string>();
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error('每组固定搭子必须为两人');
    for (const number of pair) {
      if (typeof number !== 'string' || !roster.has(number) || ['WITHDRAWN', 'WAITLISTED'].includes(roster.get(number)!.status ?? '')) throw new Error('固定搭子只能选择当前可参赛人员');
      if (used.has(number)) throw new Error('每人只能属于一组固定搭子');
      used.add(number);
    }
  }
}
export function isFixedTeam(team: readonly string[], pairs: readonly string[][]): boolean { return pairs.some((pair) => pair.length === team.length && pair.every((id) => team.includes(id))); }
/** 手动换人与自动排阵共用硬约束：组内必须同队，不能拆开上场。同性固定组合豁免混双性别规则。 */
export function validatePairLineup(format: string, players: readonly PairPlayer[], pairs: readonly string[][], a: string[], b: string[]): void {
  const all = [...a, ...b];
  if (new Set(all).size !== all.length) throw new Error('同一场不能重复选择参赛者');
  for (const pair of pairs) if (pair.some((id) => all.includes(id)) && ![a, b].some((team) => pair.every((id) => team.includes(id)))) throw new Error('固定搭子必须一起上场并保持同队');
  if (format === 'MIXED_DOUBLES') {
    const genders = new Map(players.map((p) => [p.participantNumber, p.gender]));
    for (const team of [a, b]) if (!isFixedTeam(team, pairs) && new Set(team.map((id) => genders.get(id))).size !== 2) throw new Error('未固定的混双搭档必须一男一女');
  }
}
export function pairCourtCapacity(format: string, players: readonly PairPlayer[], pairs: readonly string[][]): number {
  const fixed = new Set(pairs.flat()); const free = players.filter((p) => !fixed.has(p.participantNumber));
  const freeTeams = format === 'MIXED_DOUBLES' ? Math.min(free.filter((p) => p.gender === 'MALE').length, free.filter((p) => p.gender === 'FEMALE').length) : Math.floor(free.length / 2);
  return Math.floor((pairs.length + freeTeams) / 2);
}
/** 点选一人时按合法整队替换，尽可能保留原位置；不是先拆组再等保存时报错。 */
export function adjustPairLineup(format: string, players: readonly PairPlayer[], pairs: string[][], current: string[], slot: number, selected: string): string[] {
  const fixedIds = new Set(pairs.flat()); const teams: string[][] = [];
  for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) {
    const a = players[i]!; const b = players[j]!; const team = [a.participantNumber, b.participantNumber];
    if (team.some((id) => fixedIds.has(id)) ? !isFixedTeam(team, pairs) : format === 'MIXED_DOUBLES' && a.gender === b.gender) continue;
    teams.push(team);
  }
  let best: string[] | undefined; let bestCost = Infinity;
  for (const team of teams.filter((t) => t.includes(selected))) for (const other of teams) {
    if (team.some((id) => other.includes(id))) continue;
    const chosen = [...team]; if (chosen[slot % 2] !== selected) chosen.reverse();
    for (const opposite of [other, [...other].reverse()]) {
      const lineup = slot < 2 ? [...chosen, ...opposite] : [...opposite, ...chosen];
      const cost = lineup.reduce((sum, id, index) => sum + (id === current[index] ? 0 : 2) + (current.includes(id) ? 0 : 1), 0);
      if (cost < bestCost) { bestCost = cost; best = lineup; }
    }
  }
  if (!best) throw new Error('该选择无法组成保持固定搭子的合法对阵');
  return best;
}
/**
 * 只在配置了固定搭子时启用，普通自由转沿用原算法。
 * 固定二人组是不可分割的单元；未固定者枚举合法队伍，再按累计上场、连续上场、
 * 重复对手和重复搭档成本选场。每一步检查余下人员仍能填满剩余场地，避免贪心
 * 用掉唯一可配的人导致后面的场地空缺。不能同时满足时不会拆开固定关系。
 */
export function generateFixedPairMatches(input: { format: string; players: readonly PairPlayer[]; pairs: FixedPairs; courtCount: number; rounds: number; startRound?: number; history?: readonly PairMatch[] }): PairMatch[] {
  validateFixedPairs(input.format, input.players, input.pairs);
  const capacity = pairCourtCapacity(input.format, input.players, input.pairs);
  if (capacity < 1) throw new Error('当前固定搭子与性别配置无法组成双打对阵，请调整搭子或参赛名单');
  const courts = Math.min(input.courtCount, capacity); const result: PairMatch[] = [];
  const plays = new Map<string, number>(); const last = new Map<string, number>(); const streak = new Map<string, number>();
  const partners = new Map<string, number>(); const opponents = new Map<string, number>(); const matchups = new Map<string, number>();
  const key = (ids: readonly string[]) => [...ids].sort().join('|'); const value = (map: Map<string, number>, id: string) => map.get(id) ?? 0;
  const add = (map: Map<string, number>, id: string) => map.set(id, value(map, id) + 1);
  const record = (m: PairMatch) => {
    for (const id of [...m.teamAPlayerIds, ...m.teamBPlayerIds]) {
      add(plays, id); streak.set(id, last.get(id) === m.roundNumber - 1 ? value(streak, id) + 1 : 1); last.set(id, m.roundNumber);
    }
    add(partners, key(m.teamAPlayerIds)); add(partners, key(m.teamBPlayerIds));
    for (const a of m.teamAPlayerIds) for (const b of m.teamBPlayerIds) add(opponents, key([a, b]));
    add(matchups, key([key(m.teamAPlayerIds), key(m.teamBPlayerIds)]));
  };
  [...(input.history ?? [])].sort((a, b) => a.roundNumber - b.roundNumber).forEach(record);
  for (let round = input.startRound ?? 1; round < (input.startRound ?? 1) + input.rounds; round++) {
    let available = [...input.players];
    for (let court = 1; court <= courts; court++) {
      const present = new Set(available.map((p) => p.participantNumber));
      const fixed = input.pairs.filter((pair) => pair.every((id) => present.has(id))); const fixedIds = new Set(input.pairs.flat());
      const free = available.filter((p) => !fixedIds.has(p.participantNumber)); const teams = [...fixed];
      for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (input.format !== 'MIXED_DOUBLES' || free[i]!.gender !== free[j]!.gender) teams.push([free[i]!.participantNumber, free[j]!.participantNumber]);
      const selectionCost = (team: string[]) => team.reduce((sum, id) => sum + value(plays, id) * 100000 + (last.get(id) === round - 1 ? value(streak, id) >= 2 ? 10000000 : 10000 : 0), 0)
        + (isFixedTeam(team, input.pairs) ? 0 : value(partners, key(team)) * 1000);
      // 64 人时最多 2016 支候选队，先按体力成本排序，循环中不再重复计算。
      const costs = new Map(teams.map((team) => [team, selectionCost(team)])); teams.sort((a, b) => costs.get(a)! - costs.get(b)!);
      // 控制大名单在手机上的耗时：优先枚举体力成本最低的 64 队，并保留全部固定组。
      // 若候选不足再扩展；不是限制人员数，每安排一个场地都会重新按剩余人员建队。
      let best: { a: string[]; b: string[]; cost: number } | undefined;
      for (const limit of [64, 128, teams.length]) {
      const candidates = [...new Set([...teams.slice(0, limit), ...fixed])];
      for (let i = 0; i < candidates.length; i++) for (let j = i + 1; j < candidates.length; j++) {
        const a = candidates[i]!; const b = candidates[j]!; if (a.some((id) => b.includes(id))) continue;
        const baseCost = costs.get(a)! + costs.get(b)!;
        if (best && baseCost > best.cost) continue;
        const ids = new Set([...a, ...b]); const remaining = available.filter((p) => !ids.has(p.participantNumber));
        if (pairCourtCapacity(input.format, remaining, fixed.filter((pair) => pair.every((id) => !ids.has(id)))) < courts - court) continue;
        let cost = baseCost + value(matchups, key([key(a), key(b)])) * 10000;
        for (const x of a) for (const y of b) cost += value(opponents, key([x, y])) * 200;
        // 轻量确定性扰动避免同成本永远使用编号排序；相同数据可复现。
        cost += [...a, ...b].reduce((sum, id, index) => sum + ((Number(id) || id.length) * (index + 3) * (round + 7)) % 97, 0) / 100;
        if (!best || cost < best.cost) best = { a, b, cost };
      }
      if (best) break;
      }
      if (!best) throw new Error('固定搭子配置无法排满场地，请调整搭子或场地数');
      const match = { roundNumber: round, courtNumber: court, teamAPlayerIds: best.a, teamBPlayerIds: best.b };
      result.push(match); record(match); const used = new Set([...best.a, ...best.b]); available = available.filter((p) => !used.has(p.participantNumber));
    }
  }
  return result;
}
