import { request } from '../../services/api-client';
import { deleteDraft, listDrafts, listPersistentDrafts } from '../../services/draft-service';
import { deleteEvent, getEvent, listEvents, listMatches } from '../../services/event-api';
import { beginOfflineSession, resetOfflineSession } from '../../services/offline-session';
import { enterOfflineMode, isOfflineMode, leaveOfflineMode } from '../../services/runtime-mode';
import { getRelay, listRelays, resetOfflineRelays } from '../../services/team-relay-api';
import { completeEventShare } from '../../services/match-share';
import { copyShareText } from '../../services/share-service';
import { packRelay } from '../../shared/team-relay';
import type { ApiEventRecord, EventDraftRecord } from '../../shared/models';

type Category = 'ALL' | 'IN_PROGRESS' | 'REGISTRATION_OPEN' | 'DRAFT' | 'FINISHED';
type OfflineExport = { id: string; label: string; kind: 'event' | 'relay' };
interface HomeData {
  serverStatus: 'checking' | 'online' | 'offline'; drafts: EventDraftRecord[]; events: ApiEventRecord[];
  inProgressEvents: ApiEventRecord[]; registrationEvents: ApiEventRecord[]; finishedEvents: ApiEventRecord[];
  activeCategory: Category; openRowKey: string; loading: boolean; offlineMode: boolean;
  offlineExit: 'closed' | 'confirm' | 'export'; exportItems: OfflineExport[]; exportIndex: number;
  offlineExportBusy: boolean; exportMessage: string;
}
interface HomeMethods {
  loadData(): Promise<void>; applyEventLists(events: ApiEventRecord[], offlineMode: boolean): void; checkServer(): Promise<void>; createEvent(): void; selectCategory(event: WechatMiniprogram.TouchEvent): void;
  openDraft(event: WechatMiniprogram.TouchEvent): void; openEvent(event: WechatMiniprogram.TouchEvent): void;
  editDraft(event: WechatMiniprogram.TouchEvent): void; removeDraft(event: WechatMiniprogram.TouchEvent): Promise<void>;
  removeEvent(event: WechatMiniprogram.TouchEvent): Promise<void>; onRowTouchStart(event: WechatMiniprogram.TouchEvent): void;
  onRowTouchEnd(event: WechatMiniprogram.TouchEvent): void; onDraftLongPress(event: WechatMiniprogram.TouchEvent): Promise<void>;
  onEventLongPress(event: WechatMiniprogram.TouchEvent): Promise<void>; closeActions(): void;
  useOfflineMode(): void; restartAndReconnect(): void; importGame(): void;
  closeOfflineExit(): void; showOfflineExports(): Promise<void>; confirmOfflineExit(): void; returnToOfflineExit(): void;
  chooseOfflineExport(event: WechatMiniprogram.CustomEvent<{ value: string }>): void; copyOfflineExport(): Promise<void>;
}

let gesture: { x: number; y: number; key: string } | undefined;

Page<HomeData, HomeMethods>({
  data: { serverStatus: 'checking', drafts: [], events: [], inProgressEvents: [], registrationEvents: [], finishedEvents: [], activeCategory: 'ALL', openRowKey: '', loading: false, offlineMode: false,
    offlineExit: 'closed', exportItems: [], exportIndex: 0, offlineExportBusy: false, exportMessage: '' },
  onShow() { void this.loadData(); },
  async loadData() {
    this.setData({ loading: true, drafts: listDrafts() });
    if (isOfflineMode()) {
      const events = await listEvents();
      this.applyEventLists(events, true);
      this.setData({ serverStatus: 'offline', offlineMode: true, loading: false });
      return;
    }
    try {
      const events = await listEvents();
      this.applyEventLists(events, false); this.setData({ serverStatus: 'online', offlineMode: false });
    } catch { this.setData({ serverStatus: 'offline', offlineMode: false, events: [], inProgressEvents: [], registrationEvents: [], finishedEvents: [] }); }
    finally { this.setData({ loading: false }); }
  },
  applyEventLists(events: ApiEventRecord[], offlineMode: boolean) {
    this.setData({ events, inProgressEvents: events.filter((item) => item.status === 'IN_PROGRESS'), registrationEvents: events.filter((item) => ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'SCHEDULE_READY'].includes(item.status)), finishedEvents: events.filter((item) => ['FINISHED', 'CANCELLED'].includes(item.status)), offlineMode });
  },
  async checkServer() { try { await request({ path: '/health/live' }); this.setData({ serverStatus: 'online' }); } catch { this.setData({ serverStatus: 'offline' }); } },
  createEvent() { if (this.data.drafts.length >= 3) void wx.showToast({ title: '草稿已满，仍可直接发起球局', icon: 'none' }); void wx.navigateTo({ url: '/pages/event-create/index' }); },
  importGame() { void wx.navigateTo({ url: '/pages/event-import/index' }); },
  useOfflineMode() {
    beginOfflineSession(listPersistentDrafts()); enterOfflineMode();
    void wx.showToast({ title: '已进入离线模式', icon: 'success' }); void this.loadData();
  },
  restartAndReconnect() {
    if (isOfflineMode()) this.setData({ offlineExit: 'confirm', exportMessage: '' });
  },
  closeOfflineExit() {
    if (!this.data.offlineExportBusy) this.setData({ offlineExit: 'closed' });
  },
  returnToOfflineExit() {
    if (!this.data.offlineExportBusy) this.setData({ offlineExit: 'confirm' });
  },
  confirmOfflineExit() {
    if (!isOfflineMode() || this.data.offlineExit !== 'confirm' || this.data.offlineExportBusy) return;
    this.setData({ offlineExit: 'closed' });
    resetOfflineSession(); resetOfflineRelays(); leaveOfflineMode();
    void wx.reLaunch({ url: '/pages/home/index' });
  },
  async showOfflineExports() {
    if (!isOfflineMode() || this.data.offlineExit !== 'confirm' || this.data.offlineExportBusy) return;
    this.setData({ offlineExit: 'export', offlineExportBusy: true, exportIndex: 0, exportItems: [], exportMessage: '' });
    try {
      const [events, relays] = await Promise.all([listEvents(), listRelays()]);
      this.setData({ exportItems: [
        ...events.map((event): OfflineExport => ({ id: event.id, label: `个人赛 · ${event.title}`, kind: 'event' })),
        ...relays.map((relay): OfflineExport => ({ id: relay.id, label: `团体赛 · ${relay.name}`, kind: 'relay' })),
      ] });
    } catch {
      this.setData({ exportMessage: '读取离线活动失败，请返回后重试。' });
    } finally { this.setData({ offlineExportBusy: false }); }
  },
  chooseOfflineExport(event) {
    if (!this.data.offlineExportBusy) this.setData({ exportIndex: Number(event.detail.value), exportMessage: '' });
  },
  async copyOfflineExport() {
    const item = this.data.exportItems[this.data.exportIndex];
    if (!item || !isOfflineMode() || this.data.offlineExit !== 'export' || this.data.offlineExportBusy) return;
    this.setData({ offlineExportBusy: true, exportMessage: '' });
    try {
      let text: string;
      if (item.kind === 'relay') text = packRelay((await getRelay(item.id)).actions);
      else {
        const [event, matches] = await Promise.all([getEvent(item.id), listMatches(item.id, 'ALL')]);
        text = completeEventShare(event, matches);
      }
      await copyShareText(text);
      this.setData({ exportMessage: `已复制「${item.label}」。请粘贴到聊天或备忘录保存，再复制下一项。` });
    } catch (error) {
      const reason = error instanceof Error ? error.message : '剪贴板写入失败，请重试';
      this.setData({ exportMessage: `导出失败：${reason}。当前离线数据仍在。` });
    } finally { this.setData({ offlineExportBusy: false }); }
  },
  selectCategory(event) { this.setData({ activeCategory: event.currentTarget.dataset.category as Category, openRowKey: '' }); },
  openDraft(event) { if (this.data.openRowKey) { this.closeActions(); return; } void wx.navigateTo({ url: `/pages/draft-detail/index?id=${String(event.currentTarget.dataset.id)}` }); },
  openEvent(event) { if (this.data.openRowKey) { this.closeActions(); return; } void wx.navigateTo({ url: `/pages/event-detail/index?eventId=${String(event.currentTarget.dataset.id)}` }); },
  editDraft(event) { const id = String(event.currentTarget.dataset.id); this.closeActions(); void wx.navigateTo({ url: `/pages/event-create/index?draftId=${id}` }); },
  async removeDraft(event) { const id = String(event.currentTarget.dataset.id); const result = await wx.showModal({ title: '删除草稿', content: '删除后无法恢复，是否继续？' }); if (!result.confirm) return; deleteDraft(id); this.closeActions(); await this.loadData(); },
  async removeEvent(event) { const id = String(event.currentTarget.dataset.id); const result = await wx.showModal({ title: '删除球局', content: '是否确认删除该球局？' }); if (!result.confirm) return; try { await deleteEvent(id); this.closeActions(); await this.loadData(); } catch (error) { void wx.showToast({ title: error instanceof Error ? error.message : '删除失败', icon: 'none' }); } },
  onRowTouchStart(event) { const touch = event.touches[0]; if (!touch) return; gesture = { x: touch.clientX, y: touch.clientY, key: String(event.currentTarget.dataset.key) }; },
  onRowTouchEnd(event) { const touch = event.changedTouches[0]; if (!touch || !gesture) return; const dx = touch.clientX - gesture.x; const dy = touch.clientY - gesture.y; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) this.setData({ openRowKey: dx < 0 ? gesture.key : '' }); gesture = undefined; },
  async onDraftLongPress(event) {
    const id = String(event.currentTarget.dataset.id);
    try {
      const result = await wx.showActionSheet({ itemList: ['编辑', '删除'] });
      if (result.tapIndex === 0) void wx.navigateTo({ url: `/pages/event-create/index?draftId=${id}` });
      else if (result.tapIndex === 1) await this.removeDraft({ currentTarget: { dataset: { id } } } as unknown as WechatMiniprogram.TouchEvent);
    } catch (error) {
      // 点击“取消”时微信会以 fail cancel 拒绝 Promise，这是正常交互，不应上报为业务错误。
      if (!isActionSheetCancel(error)) void wx.showToast({ title: '操作菜单打开失败', icon: 'none' });
    }
  },
  async onEventLongPress(event) {
    const id = String(event.currentTarget.dataset.id);
    try {
      const result = await wx.showActionSheet({ itemList: ['删除'] });
      if (result.tapIndex === 0) await this.removeEvent({ currentTarget: { dataset: { id } } } as unknown as WechatMiniprogram.TouchEvent);
    } catch (error) {
      if (!isActionSheetCancel(error)) void wx.showToast({ title: '操作菜单打开失败', icon: 'none' });
    }
  },
  closeActions() { this.setData({ openRowKey: '' }); },
});

function isActionSheetCancel(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errMsg = 'errMsg' in error ? String((error as { errMsg?: unknown }).errMsg ?? '') : '';
  return errMsg.includes('showActionSheet:fail cancel');
}
