interface Player { participantNumber: string; nickname: string; status?: string; }
export {};
Component({
  properties: { participants: { type: Array, value: [] }, value: { type: Array, value: [] }, disabled: { type: Boolean, value: false } },
  data: { chooserVisible: false, firstNumber: '', choices: [] as Player[], pairViews: [] as { label: string; index: number }[] },
  observers: { 'participants,value': function () { this.refresh(); } },
  methods: {
    refresh() {
      const roster = this.data.participants as Player[]; const pairs = this.data.value as string[][];
      this.setData({ pairViews: pairs.map((pair, index) => ({ index, label: pair.map((id) => id + '·' + (roster.find((p) => p.participantNumber === id)?.nickname ?? '未找到人员')).join(' ↔ ') })) });
    },
    addPair() {
      if (this.data.disabled) return;
      const used = new Set((this.data.value as string[][]).flat());
      const choices = (this.data.participants as Player[]).filter((p) => !used.has(p.participantNumber) && !['WITHDRAWN', 'WAITLISTED'].includes(p.status ?? ''));
      if (choices.length < 2) { void wx.showToast({ title: '至少需要两名未固定的可参赛人员', icon: 'none' }); return; }
      this.setData({ chooserVisible: true, firstNumber: '', choices });
    },
    choose(event: WechatMiniprogram.TouchEvent) {
      const number = String(event.currentTarget.dataset.number);
      if (!this.data.choices.some((p) => p.participantNumber === number)) return;
      if (!this.data.firstNumber) { this.setData({ firstNumber: number }); return; }
      if (number === this.data.firstNumber) { this.setData({ firstNumber: '' }); return; }
      this.triggerEvent('change', { pairs: [...this.data.value, [this.data.firstNumber, number]] });
      this.setData({ chooserVisible: false, firstNumber: '' });
    },
    removePair(event: WechatMiniprogram.TouchEvent) {
      if (!this.data.disabled) this.triggerEvent('change', { pairs: this.data.value.filter((_, index) => index !== Number(event.currentTarget.dataset.index)) });
    },
    close() { this.setData({ chooserVisible: false, firstNumber: '' }); }, noop() {},
  },
});
