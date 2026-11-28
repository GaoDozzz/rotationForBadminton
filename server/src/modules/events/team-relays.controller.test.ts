import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../database/prisma.service';
import type { IdentityService } from './identity.service';
import { TeamRelaysController } from './team-relays.controller';
import type { RelayLog } from '@zzjl/contracts';

describe('团体活动在线计分', () => {
  it('接管后只接受当前设备和版本的计分，也不向客户端返回计分设备标识', async () => {
    const actions: RelayLog = [['n', '测试', false], ['t', '甲'], ['t', '乙']];
    for (const team of [0, 1]) actions.push(['p', team, '甲' + team, 'M'], ['p', team, '乙' + team, 'F']);
    const plan: [[number, number], [number, number]][] = Array.from({ length: 9 }, () => [[0, 1], [0, 1]]);
    actions.push(['f', 0, 1, plan], ['s', 0]);
    const row = { id: 'relay', ownerId: 'owner', scorerKey: 'device-first', name: '测试', actions, revision: 1 };
    const write = vi.fn(async ({ where, data }) => {
      if (where.revision !== row.revision) return { count: 0 };
      Object.assign(row, data, { revision: row.revision + 1 }); return { count: 1 };
    });
    const controller = new TeamRelaysController({ teamRelay: { findFirst: async () => ({ ...row }), updateMany: write } } as unknown as PrismaService,
      { ensureUser: async () => ({ id: 'owner' }) } as unknown as IdentityService);
    await expect(controller.update('relay', { revision: 1, deviceKey: 'device-second', action: ['g', 0, 0] })).rejects.toThrow('另一台设备');
    const claim = await controller.claim('relay', { revision: 1, deviceKey: 'device-second' });
    expect(claim).not.toHaveProperty('scorerKey');
    expect(claim.revision).toBe(2);
    await expect(controller.update('relay', { revision: 1, deviceKey: 'device-first', action: ['g', 0, 0] })).rejects.toThrow('刷新');
    const update = await controller.update('relay', { revision: 2, deviceKey: 'device-second', action: ['g', 0, 0] });
    expect(update.revision).toBe(3);
    await expect(controller.update('relay', { revision: 2, deviceKey: 'device-second', action: ['g', 0, 0] })).rejects.toThrow('刷新');
    expect(row.actions.filter((action) => action[0] === 'g')).toHaveLength(1);
  });
});
