import { describe, expect, it, vi } from 'vitest';
import { EventsService } from './events.service';
import type { PrismaService } from '../../database/prisma.service';
import type { RedisService } from '../../cache/redis.service';
import type { IdentityService } from './identity.service';

function setup() {
  const participants = Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, participantNumber: String(i + 1), nickname: `测试${i}`, gender: i % 2 ? 'FEMALE' : 'MALE', status: 'ACTIVE' }));
  let state = { event: { id: 'event', organizerId: 'owner', matchFormat: 'DOUBLES', status: 'IN_PROGRESS', rounds: 10, courtCount: 1, fixedPairs: [] as string[][], scheduleVersion: 0 }, participants,
    matches: Array.from({ length: 10 }, (_, i) => ({ id: `match${i}`, roundNumber: i + 1, courtNumber: 1, status: i ? 'SCHEDULED' : 'COMPLETED', teamAScore: i ? 0 : 21, teamBScore: i ? 0 : 18,
      players: participants.slice(0, 4).map((p, index) => ({ participantId: p.id, side: index < 2 ? 'A' : 'B', position: index % 2 })),
    })),
  };
  const tx = {
    event: {
      findUnique: async () => structuredClone(state.event), findFirst: async () => structuredClone(state.event), findUniqueOrThrow: async () => structuredClone(state.event),
      update: async ({ data }: any) => { if (data.fixedPairs) state.event.fixedPairs = data.fixedPairs; if (data.scheduleVersion) state.event.scheduleVersion++; return state.event; },
    },
    participant: { findMany: async ({ where }: any) => state.participants.filter((p) => !where.status || p.status === where.status) },
    match: {
      findMany: async () => state.matches.filter((m) => !['SCHEDULED', 'CANCELLED'].includes(m.status)),
      updateMany: async () => { state.matches.filter((m) => m.status === 'SCHEDULED').forEach((m) => { m.status = 'CANCELLED'; }); },
      create: async ({ data }: any) => { state.matches.push({ ...data, id: `new${state.matches.length}`, status: 'SCHEDULED', teamAScore: 0, teamBScore: 0, players: data.players.create }); },
    },
    auditLog: { create: vi.fn(async () => ({})) },
  };
  const prisma = { ...tx, $transaction: async (operation: (client: typeof tx) => Promise<unknown>) => { const snapshot = structuredClone(state); try { return await operation(tx); } catch (e) { state = snapshot; throw e; } } };
  const service = new EventsService(prisma as unknown as PrismaService, { withLock: (_key: string, action: () => Promise<unknown>) => action() } as unknown as RedisService, { ensureUser: async () => ({ id: 'owner' }) } as unknown as IdentityService);
  return { service, state: () => state };
}
describe('organizer fixed-pair updates', () => {
  it('persists pairs and replaces only scheduled rounds, preserving completed history', async () => {
    const { service, state } = setup(); const first = structuredClone(state().matches[0]);
    await service.updateFixedPairs('event', 'owner', [['1', '5']]);
    expect(state().event.fixedPairs).toEqual([['1', '5']]); expect(state().matches[0]).toEqual(first);
    const active = state().matches.filter((m) => m.status !== 'CANCELLED'); expect(active).toHaveLength(10);
    expect(new Set(active.map((m) => m.roundNumber)).size).toBe(10);
    for (const m of active.slice(1)) {
      const side = m.players.find((p) => p.participantId === 'p1')?.side;
      expect(m.players.some((p) => p.participantId === 'p5')).toBe(!!side);
      if (side) expect(m.players.find((p) => p.participantId === 'p5')?.side).toBe(side);
    }
  });
  it('rolls back the whole update if mixed pairs make the remaining courts impossible', async () => {
    const { service, state } = setup(); state().event.matchFormat = 'MIXED_DOUBLES'; state().participants.splice(4);
    const before = structuredClone(state());
    await expect(service.updateFixedPairs('event', 'owner', [['1', '3']])).rejects.toThrow('无法组成');
    expect(state()).toEqual(before);
  });
  it('rejects unauthorized changes and finished events', async () => {
    const { service, state } = setup(); state().event.organizerId = 'other';
    await expect(service.updateFixedPairs('event', 'owner', [])).rejects.toThrow('组织者');
    state().event.organizerId = 'owner'; state().event.status = 'FINISHED';
    await expect(service.updateFixedPairs('event', 'owner', [])).rejects.toThrow('已结束');
  });
});
