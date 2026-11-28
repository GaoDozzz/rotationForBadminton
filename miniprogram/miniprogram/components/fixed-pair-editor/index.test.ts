import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
let definition: any;
beforeAll(async () => {
  vi.stubGlobal('Component', (value: unknown) => { definition = value; });
  vi.stubGlobal('wx', { showToast: vi.fn() }); await import('./index');
});
afterAll(() => vi.unstubAllGlobals());
function instance(value: string[][] = []) {
  return { ...definition.methods, data: { ...structuredClone(definition.data), value, disabled: false, participants: [
    { participantNumber: '1', nickname: '甲', status: 'ACTIVE' }, { participantNumber: '2', nickname: '乙', status: 'ACTIVE' },
    { participantNumber: '3', nickname: '丙', status: 'WITHDRAWN' }, { participantNumber: '4', nickname: '丁', status: 'WAITLISTED' },
  ] }, setData(data: object) { Object.assign(this.data, data); }, triggerEvent: vi.fn() };
}
describe('fixed partner selector', () => {
  it('selects two available people without exposing withdrawn/waitlisted players', () => {
    const component = instance(); component.addPair(); expect(component.data.choices.map((p: any) => p.participantNumber)).toEqual(['1', '2']);
    component.choose({ currentTarget: { dataset: { number: '1' } } });
    expect(component.triggerEvent).not.toHaveBeenCalled();
    component.choose({ currentTarget: { dataset: { number: '2' } } });
    expect(component.triggerEvent).toHaveBeenCalledWith('change', { pairs: [['1', '2']] }); expect(component.data.chooserVisible).toBe(false);
  });
  it('does not allow a person to join multiple pairs and supports removing the pair', () => {
    const component = instance([['1', '2']]); component.addPair(); expect(component.data.chooserVisible).toBe(false);
    component.removePair({ currentTarget: { dataset: { index: 0 } } }); expect(component.triggerEvent).toHaveBeenCalledWith('change', { pairs: [] });
  });
  it('does not change a disabled selector', () => {
    const component = instance([['1', '2']]); component.data.disabled = true;
    component.addPair(); component.removePair({ currentTarget: { dataset: { index: 0 } } }); expect(component.triggerEvent).not.toHaveBeenCalled();
  });
});
