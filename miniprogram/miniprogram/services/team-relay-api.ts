import { request } from './api-client';
import { isOfflineMode } from './runtime-mode';
import { applyRelay, MAX_ACTIONS, packRelay, replayRelay, type Action, type RelayLog } from '../shared/team-relay';
export interface RelayEntry { id: string; name: string; revision: number; actions: RelayLog; }
const entries = new Map<string, RelayEntry>();
export function resetOfflineRelays() { entries.clear(); }
const path = '/team-relays';
function scorerDeviceKey(): string {
  const key = 'team-relay-scorer-device';
  const saved = wx.getStorageSync<string>(key);
  if (saved) return saved;
  const value = Date.now().toString(36) + Math.random().toString(36).slice(2);
  wx.setStorageSync(key, value); return value;
}
export async function claimRelayScorer(entry: RelayEntry): Promise<RelayEntry> {
  if (isOfflineMode()) return entry;
  return request({ path: path + '/' + entry.id + '/scorer', method: 'PUT', body: { revision: entry.revision, deviceKey: scorerDeviceKey() } });
}
export async function listRelays(): Promise<Pick<RelayEntry, 'id' | 'name'>[]> {
  return isOfflineMode() ? [...entries.values()].reverse() : request({ path });
}
export async function getRelay(id: string): Promise<RelayEntry> {
  if (!isOfflineMode()) return request({ path: path + '/' + id });
  const entry = entries.get(id);
  if (!entry) throw new Error('活动不存在');
  return entry;
}
export async function createRelay(actions: RelayLog, key: string): Promise<RelayEntry> {
  const text = packRelay(actions);
  if (!isOfflineMode()) return request({ path, method: 'POST', body: { text, key } });
  const existing = entries.get(key);
  if (existing) return existing;
  const entry = { id: key, name: replayRelay(actions).name, revision: 0, actions };
  entries.set(key, entry); return entry;
}
export async function updateRelay(entry: RelayEntry, action: Action): Promise<RelayEntry> {
  if (!isOfflineMode()) return request({ path: path + '/' + entry.id, method: 'PUT', body: { revision: entry.revision, action, deviceKey: scorerDeviceKey() } });
  if (entry.actions.length >= MAX_ACTIONS) throw new Error('已达到记录上限');
  if (entries.get(entry.id)?.revision !== entry.revision) throw new Error('活动已更新，请刷新后继续');
  const state = applyRelay(replayRelay(entry.actions), action);
  const next = { ...entry, name: state.name, actions: [...entry.actions, action], revision: entry.revision + 1 };
  entries.set(next.id, next); return next;
}
