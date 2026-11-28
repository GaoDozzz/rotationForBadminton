import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MatchFormat, RegistrationMode, Gender } from '../../shared/contracts';
import { beginOfflineSession, listOfflineDrafts } from '../../services/offline-session';
import { enterOfflineMode, leaveOfflineMode } from '../../services/runtime-mode';
let definition: any;
beforeAll(async () => {
  vi.stubGlobal('Page', (value: unknown) => { definition = value; });
  vi.stubGlobal('wx', { showToast: vi.fn(), redirectTo: vi.fn() }); await import('./index');
});
beforeEach(() => { beginOfflineSession([]); enterOfflineMode(); });
afterAll(() => { leaveOfflineMode(); vi.unstubAllGlobals(); });
function page() {
  return { ...definition, data: { ...structuredClone(definition.data), title: '草稿测试', registrationMode: RegistrationMode.OrganizerManaged, fixedPairs: [['1', '2']], manualParticipants: Array.from({ length: 4 }, (_, i) => ({ localId: `local${i}`, participantNumber: String(i + 1), nickname: `测试${i}`, gender: Gender.Male })) }, setData(data: object) { Object.assign(this.data, data); } };
}
describe('create and draft fixed-pair configuration', () => {
  it('updates paired numbers on rename and unpairs removed people', () => {
    const current = page(); current.onParticipantNumberBlur({ currentTarget: { dataset: { id: 'local0' } }, detail: { value: '10' } });
    expect(current.data.fixedPairs).toEqual([['10', '2']]);
    current.removeManualParticipant({ currentTarget: { dataset: { id: 'local1' } } }); expect(current.data.fixedPairs).toEqual([]);
  });
  it('preserves pair configuration when saving and reopening a draft', async () => {
    const current = page(); await current.saveCurrentDraft(); const saved = listOfflineDrafts()[0]!;
    expect(saved.fixedPairs).toEqual([['1', '2']]); const reopened = page(); reopened.onLoad({ draftId: saved.id }); expect(reopened.data.fixedPairs).toEqual(saved.fixedPairs);
  });
  it('clears pairs when changing to singles', () => {
    const current = page(); current.selectFormat({ currentTarget: { dataset: { format: MatchFormat.Singles } } }); expect(current.data.fixedPairs).toEqual([]);
  });
});
