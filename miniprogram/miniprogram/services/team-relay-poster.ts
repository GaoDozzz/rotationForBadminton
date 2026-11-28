import { wrapPosterText } from './match-share';
import { relayRankings, relayType, type Relay } from '../shared/team-relay';

type PosterBlock = { left: string[]; right?: string[]; heading?: boolean; height: number };

export function personalRelayRows(relay: Relay, teamFilter = -1) {
  return relayRankings(relay).people.filter((row) => row.played > 0 && (teamFilter < 0 || row.index === teamFilter)).map((row, index) => {
    const partners = new Map<string, number>();
    const opponents = new Map<string, number>();
    for (const fixture of relay.fixtures) {
      if (fixture.play?.phase !== 'finished') continue;
      const side = fixture.teams.indexOf(row.index);
      if (side !== 0 && side !== 1) continue;
      const other = side === 0 ? 1 : 0;
      const ownTeam = relay.teams[row.index]!;
      const otherTeam = relay.teams[fixture.teams[other]]!;
      for (const segment of fixture.play.segments) {
        // 每名搭档或对手每段最多记一次，段内替补只按实际共同在场的得分记录统计。
        const actualPartners = new Set<string>();
        const actualOpponents = new Set<string>();
        for (const step of segment.steps) {
          if (!step.lineup[side].includes(row.playerIndex)) continue;
          for (const id of step.lineup[side]) if (id !== row.playerIndex) actualPartners.add(ownTeam.players[id]!.name);
          for (const id of step.lineup[other]) actualOpponents.add(otherTeam.players[id]!.name);
        }
        for (const name of actualPartners) partners.set(name, (partners.get(name) ?? 0) + 1);
        for (const name of actualOpponents) opponents.set(name, (opponents.get(name) ?? 0) + 1);
      }
    }
    const format = (values: Map<string, number>) => [...values].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ×${count}`).join('、');
    return { ...row, rank: index + 1, partners: format(partners), opponents: format(opponents) };
  });
}

export async function sharePersonalRelayPoster(page: WechatMiniprogram.Component.TrivialInstance, relay: Relay, teamFilter = -1) {
  const rows = personalRelayRows(relay, teamFilter);
  if (!rows.length) throw new Error('该范围暂无完赛个人积分');
  const blocks: PosterBlock[] = rows.flatMap((row) => {
    const heading = wrapPosterText(`第 ${row.rank} 名 · ${row.name}（${row.team}）`, 29);
    const stats = `净胜分 ${row.difference > 0 ? '+' : ''}${row.difference}　出场 ${row.played} 段　段均 ${row.average}`;
    const left = wrapPosterText('搭档 · ' + (row.partners || '—'), 17);
    const right = wrapPosterText('对手 · ' + (row.opponents || '—'), 17);
    return [{ left: heading, heading: true, height: 15 + heading.length * 19 },
      { left: [stats, ...left], right, height: 23 + Math.max(left.length, right.length) * 16 }];
  });
  await renderRelayPoster(page, relay.name, '百分大战 · 个人积分榜（× 为共同出场段数）', blocks);
}

export async function shareRelayPoster(page: WechatMiniprogram.Component.TrivialInstance, relay: Relay) {
  if (!relay.fixtures.length) throw new Error('请先生成对阵');
  const blocks: PosterBlock[] = [];
  for (const [i, fixture] of relay.fixtures.entries()) {
    const a = relay.teams[fixture.teams[0]]!;
    const b = relay.teams[fixture.teams[1]]!;
    const play = fixture.play;
    const heading = wrapPosterText(`第 ${i + 1} 场　${a.name} vs ${b.name}　${play ? play.total.join(':') : '待开赛'}`, 32);
    blocks.push({ left: heading, heading: true, height: 15 + heading.length * 19 });
    fixture.plan.forEach((lineup, j) => {
      const record = play?.segments[j];
      const played = record?.lineup ?? lineup;
      const names = (side: 0 | 1) => {
        const team = side === 0 ? a : b;
        const text = played[side].map((id) => team.players[id]!.name).join(' / ');
        const subs = record?.substitutions.filter((item) => item.lineup[side].some((id, index) => id !== played[side][index]));
        return wrapPosterText(text + (subs?.length ? '（有替补）' : ''), 14);
      };
      const left = names(0); const right = names(1);
      const scores = [0, 0];
      record?.steps.forEach((step) => { scores[step.side]! += step.points; });
      const ended = play && ['finished', 'cancelled', 'forfeit'].includes(play.phase);
      const label = record ? scores.join(':') : ended ? '未启用' : j >= 5 ? '备用' : '待赛';
      blocks.push({ left: [`第 ${j + 1} 段　${label}　${relayType(a, played[0])} / ${relayType(b, played[1])}`, ...left], right, height: 16 + Math.max(left.length, right.length) * 16 });
    });
  }
  await renderRelayPoster(page, relay.name, '百分大战 · 完整对阵', blocks);
}
async function renderRelayPoster(page: WechatMiniprogram.Component.TrivialInstance, name: string, subtitle: string, blocks: PosterBlock[]) {
  const width = 520;
  const title = wrapPosterText(name, 24);
  const header = 47 + title.length * 24;
  const logicalHeight = header + blocks.reduce((sum, block) => sum + block.height, 0) + 20;
  // 所有对抗场放入单张图。在高段数活动中等比例缩放整张画布，避免截掉尾部。
  const scale = Math.min(1.5, 7900 / logicalHeight);
  const canvasWidth = Math.ceil(width * scale);
  const height = Math.min(7900, Math.ceil(logicalHeight * scale));
  await new Promise<void>((done) => page.setData({ canvasWidth, canvasHeight: height }, done));
  const ctx = wx.createCanvasContext('relayPoster', page);
  ctx.scale(scale, scale);
  ctx.setFillStyle('#f2f7f5'); ctx.fillRect(0, 0, width, logicalHeight);
  ctx.setFillStyle('#087557'); ctx.fillRect(0, 0, width, header - 10);
  ctx.setFillStyle('#ffffff'); ctx.setFontSize(22);
  title.forEach((line, i) => ctx.fillText(line, 16, 27 + i * 24));
  ctx.setFontSize(12); ctx.fillText(subtitle, 16, header - 19);
  let y = header;
  for (const block of blocks) {
    ctx.setFillStyle(block.heading ? '#d8eee4' : '#ffffff');
    ctx.fillRect(10, y, width - 20, block.height - 2);
    ctx.setFillStyle(block.heading ? '#07523e' : '#25483c'); ctx.setFontSize(block.heading ? 16 : 13);
    block.left.forEach((line, i) => ctx.fillText(line, 20, y + 14 + i * (block.heading ? 19 : 16)));
    block.right?.forEach((line, i) => ctx.fillText(line, 272, y + 30 + i * 16));
    y += block.height;
  }
  const file = await new Promise<string>((resolve, reject) => ctx.draw(false, () => wx.canvasToTempFilePath({
    canvasId: 'relayPoster', width: canvasWidth, height, destWidth: canvasWidth, destHeight: height,
    success: (result) => resolve(result.tempFilePath), fail: reject,
  }, page)));
  try { await wx.showShareImageMenu({ path: file, needShowEntrance: false }); }
  catch (error) {
    if (!(error as { errMsg?: string }).errMsg?.includes('cancel')) await wx.previewImage({ urls: [file] });
  }
}
