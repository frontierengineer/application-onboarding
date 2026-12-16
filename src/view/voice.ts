import type { LiveTranscription, LiveTranscriptionEvent, SpeechSynthesis, SpeechTranscription, Utterance, UtteranceEvent } from '../../../application';
import { type Level, type Levels, Sound } from './sound.ts';
import { Speakable } from './speakable.ts';

// Where talking with the guide is: not listening; opening the microphone; listening; or hearing the person.
export type Listening = 'off' | 'starting' | 'listening' | 'hearing';

export interface VoiceState {
  listening: Listening;
  speaking: boolean;
  // What the person has said that is not sent yet.
  heard: string;
  // Why listening or speaking does not work, worded for the person; '' when both do.
  problem: string;
}

export interface VoiceHost {
  transcription: SpeechTranscription;
  synthesis: SpeechSynthesis;
  language: string;
  // What every surface talking with the guide calls it, so that they hear as one.
  conversation: string;
  // Called on one of them alone, the one the person was heard at.
  send(text: string): void;
  changed(state: VoiceState): void;
  // Follows how loud an utterance is, until what it answers is called. A synthesizer need not tell.
  follow(utterance: Utterance, heard: (levels: Levels) => void): Promise<() => void>;
  t(token: string, values?: Record<string, string | number>): string;
}

export interface VoicePace {
  // How long after a settled phrase with no new speech it goes, so that a phrase cut in two joins up.
  settleMilliseconds: number;
  // How long a reply stands still at a sentence's end before what is held of it is spoken.
  quietMilliseconds: number;
  // How long the microphone stays open with nobody talking.
  silenceMilliseconds: number;
}
export const voicePace: VoicePace = { settleMilliseconds: 350, quietMilliseconds: 600, silenceMilliseconds: 180_000 };

// The guide's voice and ears on one surface: replies spoken as they are written, and the person heard once they press
// Talk. The platform pauses a reply the person speaks over and ends it when words come; nothing more of it is said.
export class Voice {
  private readonly host: VoiceHost;
  private readonly pace: VoicePace;
  private live: LiveTranscription | null = null;
  private listening: Listening = 'off';
  private generation = 0;
  private committed = '';
  private partial = '';
  private problem = '';
  private talking = false;
  private here = true;
  private heardHere = true;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private silence: ReturnType<typeof setTimeout> | undefined;
  private spoken: Spoken | null = null;

  constructor(host: VoiceHost, pace: VoicePace = voicePace) {
    this.host = host;
    this.pace = pace;
  }

  state(): VoiceState {
    return { listening: this.listening, speaking: this.spoken?.playing === true, heard: `${this.committed} ${this.partial}`.trim(), problem: this.problem };
  }

  // How loud what is spoken is at this moment; null where the synthesizer does not say.
  level(): Level | null {
    return this.spoken?.sound.level(performance.now()) ?? null;
  }

  // Whether the surface can speak now; or why not, in the platform's words.
  async ready(): Promise<string | null> {
    const voices = await this.host.synthesis.voices();
    return voices.ok ? null : voices.message;
  }

  // Says what there is so far of one reply, by its key; called again as it grows, and once with `over`.
  say(key: string, text: string, over: boolean): void {
    if (this.spoken?.key !== key) {
      this.spoken?.silence();
      this.spoken = new Spoken(key, this.host, this.pace.quietMilliseconds, (event) => this.uttered(event));
    }
    this.spoken.upTo(text, over);
  }

  // Says something nobody asked for, whole. Answers whether the surface took it on, and shows no problem where not.
  async offer(key: string, text: string): Promise<boolean> {
    this.spoken?.silence();
    const spoken = new Spoken(key, this.host, this.pace.quietMilliseconds, (event) => {
      if (event.kind !== 'ended' || event.reason !== 'failed') this.uttered(event);
    });
    this.spoken = spoken;
    spoken.upTo(text, true);
    return spoken.opened();
  }

  hush(): void {
    this.spoken?.silence();
    this.changed();
  }

  async listen(): Promise<void> {
    if (this.listening !== 'off') return;
    const generation = ++this.generation;
    this.problem = '';
    this.here = true;
    this.heardHere = true;
    this.become('starting');
    const opened = await this.host.transcription.live({ language: this.host.language, conversation: this.host.conversation }, (event) => {
      if (generation === this.generation) this.hear(event);
    });
    if (generation !== this.generation) {
      if (opened.ok) opened.value.cancel();
      return;
    }
    if (!opened.ok) {
      this.problem = this.host.t('voice.no_listening', { reason: opened.message });
      this.become('off');
      return;
    }
    this.live = opened.value;
    this.waitForWords();
    this.become('listening');
  }

  rest(): void {
    this.generation += 1;
    clearTimeout(this.settle);
    clearTimeout(this.silence);
    this.live?.cancel();
    this.live = null;
    this.committed = '';
    this.partial = '';
    this.talking = false;
    this.become('off');
  }

  end(): void {
    this.rest();
    this.spoken?.silence();
  }

  private hear(event: LiveTranscriptionEvent): void {
    if (event.kind === 'heard-here') {
      this.here = event.here;
    } else if (event.kind === 'speech-started') {
      clearTimeout(this.settle);
      clearTimeout(this.silence);
      this.talking = true;
      this.become('hearing');
    } else if (event.kind === 'partial') {
      this.partial = words(event.text);
      this.changed();
    } else if (event.kind === 'final') {
      this.partial = '';
      const heard = words(event.text);
      if (heard !== '') this.heardHere = this.here;
      this.committed = `${this.committed} ${heard}`.trim();
      if (!this.talking) this.settleSoon();
      else this.changed();
    } else if (event.kind === 'speech-ended') {
      this.talking = false;
      this.settleSoon();
    } else if (event.kind === 'turn-ended') {
      clearTimeout(this.settle);
      this.sendHeard();
    } else if (event.kind === 'ended') {
      this.live = null;
      const reason = event.reason === 'failed' ? event.failure.message : event.reason === 'mic-taken' ? this.host.t('voice.mic_taken') : '';
      this.rest();
      if (reason !== '') this.problem = this.host.t('voice.stopped_listening', { reason });
      this.changed();
    }
  }

  private settleSoon(): void {
    clearTimeout(this.settle);
    this.waitForWords();
    // A transcriber that judges turns says when the person is done; with one that does not, a pause does.
    if (this.live?.judgesTurns !== true) this.settle = setTimeout(() => this.sendHeard(), this.pace.settleMilliseconds);
    this.become('listening');
  }

  private waitForWords(): void {
    clearTimeout(this.silence);
    this.silence = setTimeout(() => {
      this.rest();
      this.problem = this.host.t('voice.rested');
      this.changed();
    }, this.pace.silenceMilliseconds);
  }

  private sendHeard(): void {
    const said = this.committed;
    this.committed = '';
    if (said === '') return this.changed();
    this.partial = '';
    this.spoken?.silence();
    this.changed();
    if (this.heardHere) this.host.send(said);
  }

  private uttered(event: UtteranceEvent): void {
    if (event.kind === 'started') this.problem = '';
    if (event.kind === 'ended' && event.reason === 'failed') this.problem = this.host.t('voice.no_speaking', { reason: event.failure.message });
    this.changed();
  }

  private become(listening: Listening): void {
    this.listening = listening;
    this.changed();
  }

  private changed(): void {
    this.host.changed(this.state());
  }
}

// One reply spoken as one utterance, opened at its first words. What is said follows how the reply reads once whole:
// a reply whose beginning changed is not said again from the start.
class Spoken {
  readonly key: string;
  readonly sound = new Sound();
  playing = false;
  private readonly host: VoiceHost;
  private readonly quiet: number;
  private readonly heard: (event: UtteranceEvent) => void;
  private readonly speakable = new Speakable();
  private taken = 0;
  private over = false;
  private silenced = false;
  private utterance: Promise<Utterance | null> | null = null;
  private unfollow: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(key: string, host: VoiceHost, quiet: number, heard: (event: UtteranceEvent) => void) {
    this.key = key;
    this.host = host;
    this.quiet = quiet;
    this.heard = heard;
  }

  upTo(text: string, over: boolean): void {
    if (this.over || this.silenced) return;
    const more = text.slice(this.taken);
    this.taken = Math.max(this.taken, text.length);
    if (more !== '') this.write(this.speakable.push(more));
    clearTimeout(this.timer);
    if (over) {
      this.over = true;
      this.write(this.speakable.end());
      void this.utterance?.then((utterance) => utterance?.end());
      return;
    }
    this.timer = setTimeout(() => {
      const held = this.speakable.release();
      if (held === null) return;
      this.write(`${held} `);
      void this.utterance?.then((utterance) => (this.silenced ? undefined : utterance?.flush()));
    }, this.quiet);
  }

  async opened(): Promise<boolean> {
    return await this.utterance !== null;
  }

  silence(): void {
    this.silenced = true;
    this.playing = false;
    this.unfollow?.();
    clearTimeout(this.timer);
    void this.utterance?.then((utterance) => utterance?.cancel());
  }

  private write(text: string): void {
    if (this.silenced || text.trim() === '') return;
    this.utterance ??= this.open();
    void this.utterance.then((utterance) => (this.silenced ? undefined : utterance?.write(text)));
  }

  private async open(): Promise<Utterance | null> {
    const opened = await this.host.synthesis.speak({ language: this.host.language, interruptible: true }, (event) => {
      if (this.silenced) return;
      this.playing = event.kind === 'started' || event.kind === 'resumed';
      if (event.kind !== 'ended') this.sound.heard(event.kind === 'started' ? 0 : event.playedMs, this.playing, performance.now());
      else {
        this.silenced = true;
        this.unfollow?.();
      }
      this.heard(event);
    });
    if (!opened.ok) {
      this.silenced = true;
      this.heard({ kind: 'ended', reason: 'failed', failure: opened });
      return null;
    }
    if (this.silenced) {
      opened.value.cancel();
      return null;
    }
    void this.follow(opened.value);
    return opened.value;
  }

  private async follow(utterance: Utterance): Promise<void> {
    const unfollow = await this.host.follow(utterance, (levels) => this.sound.add(levels));
    if (this.silenced) unfollow();
    else this.unfollow = unfollow;
  }
}

// How a transcriber marks a sound that is not speech, such as "[BLANK_AUDIO]", "(wind)" or "*sigh*".
const markedSound = /\[[^\]]*(?:\]|$)|\([^)]*(?:\)|$)|\*(?=\S)[^*]*(?:\*|$)|[♪♫][^♪♫]*(?:[♪♫]|$)/gu;

const words = (heard: string): string => (/[\p{L}\p{N}]/u.test(heard.replace(markedSound, ' ')) ? heard.trim() : '');
