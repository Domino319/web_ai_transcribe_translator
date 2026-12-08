/** ヘッダーの音量メーター（会議音声／マイク）と発話検知ランプ */
import type { AudioMonitorState } from '../types/contracts';
import { byId } from './dom';
import { S } from './strings';

export class AudioMonitorView {
  private readonly tab = byId('meter-tab', HTMLSpanElement);
  private readonly mic = byId('meter-mic', HTMLSpanElement);
  private readonly lamp = byId('vad-lamp', HTMLSpanElement);

  update(state: AudioMonitorState, recording: boolean): void {
    this.tab.style.width = `${Math.round(state.tabLevel * 100)}%`;
    this.mic.style.width = `${Math.round(state.micLevel * 100)}%`;
    this.tab.parentElement?.classList.toggle('no-track', recording && !state.hasTabAudioTrack);
    this.lamp.classList.toggle('on', state.isSpeechActive);
    this.lamp.title = state.isSpeechActive ? S.header.vadActive : S.header.vadIdle;
  }
}
