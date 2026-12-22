import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LiveTranscriptionEvent, UtteranceEvent } from '../../application';
import type { Levels } from '../src/view/sound.ts';
import { Voice, type VoiceHost, type VoiceState } from '../src/view/voice.ts';

const pace = { settleMilliseconds: 15, quietMilliseconds: 20, silenceMilliseconds: 80 };
const rest = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

interface Said { text: string; ended: boolean; canceled: boolean; tell(event: UtteranceEvent): void }

function room(options: { judgesTurns?: boolean; mute?: string; deaf?: string } = {}) {
  const said: Said[] = [];
  const sent: string[] = [];
  const states: VoiceState[] = [];
  const followed: { heard(levels: Levels): void; over: boolean }[] = [];
  let hear: (event: LiveTranscriptionEvent) => void = () => undefined;
  let open = 0;
  const voice = new Voice({
    language: 'en-US',
    conversation: 'guide',
    t: (token: string, values: Record<string, string | number> = {}) => [token, ...Object.values(values)].join(' '),
    send: (text: string) => sent.push(text),
    changed: (state: VoiceState) => states.push(state),
    follow: async (_utterance: unknown, heard: (levels: Levels) => void) => {
      const one = { heard, over: false };
      followed.push(one);
      return () => { one.over = true; };
    },
    synthesis: {
      voices: async () => (options.mute === undefined ? { ok: true, value: [] } : { ok: false, message: options.mute, retriable: true }),
      speak: async (_options: unknown, tell: (event: UtteranceEvent) => void) => {
        if (options.mute !== undefined) return { ok: false, message: options.mute, retriable: true };
        const one: Said = { text: '', ended: false, canceled: false, tell };
        said.push(one);
        return { ok: true, value: { write: (text: string) => { one.text += text; }, flush: () => undefined, end: () => { one.ended = true; }, cancel: () => { one.canceled = true; } } };
      },
    },
    transcription: {
      live: async (_options: unknown, tell: (event: LiveTranscriptionEvent) => void) => {
        if (options.deaf !== undefined) return { ok: false, message: options.deaf, retriable: true };
        hear = tell;
        open += 1;
        return { ok: true, value: { judgesTurns: options.judgesTurns === true, cancel: () => { open -= 1; } } };
      },
    },
  } as unknown as VoiceHost, pace);
  return { voice, said, sent, states, followed, hear: (event: Partial<LiveTranscriptionEvent> & { kind: string }) => hear(event as LiveTranscriptionEvent), open: () => open };
}

test('the greeting counts as spoken only once the surface takes it on, and where it does not the person is shown no problem', async () => {
  const able = room();
  assert.equal(await able.voice.offer('greeting', 'Hi, welcome.'), true);
  await rest(5);
  assert.deepEqual(able.said.map(({ text, ended }) => [text.trim(), ended]), [['Hi, welcome.', true]]);
  const mute = room({ mute: 'Kokoro is being downloaded.' });
  assert.equal(await mute.voice.offer('greeting', 'Hi, welcome.'), false);
  assert.equal(mute.voice.state().problem, '');
  assert.equal(await mute.voice.ready(), 'Kokoro is being downloaded.');
});

test('a reply is spoken as it is written, each word once, and the next reply silences it', async () => {
  const { voice, said } = room();
  voice.say('1', 'A deck is a screen. ', false);
  voice.say('1', 'A deck is a screen. You arrange it. ', false);
  voice.say('1', 'A deck is a screen. You arrange it. Try one.', true);
  await rest(5);
  assert.deepEqual([said[0]?.text.replace(/\s+/g, ' ').trim(), said[0]?.ended], ['A deck is a screen. You arrange it. Try one.', true]);
  voice.say('2', 'Next.', true);
  await rest(5);
  assert.deepEqual([said[0]?.canceled, said[1]?.text.trim()], [true, 'Next.']);
});

test('a reply that cannot be spoken says why, until one is', async () => {
  const options: { mute?: string } = { mute: 'Kokoro is not ready.' };
  const { voice, said } = room(options);
  voice.say('1', 'Hello.', true);
  await rest(5);
  assert.equal(voice.state().problem, 'voice.no_speaking Kokoro is not ready.');
  delete options.mute;
  voice.say('2', 'Hello again.', true);
  await rest(5);
  said[0]?.tell({ kind: 'started' } as UtteranceEvent);
  assert.deepEqual([voice.state().problem, voice.state().speaking], ['', true]);
});

test('what the person says goes once they pause, in one piece where a pause cut it, and silences the reply being spoken', async () => {
  const { voice, said, sent, hear } = room();
  voice.say('1', 'A long reply. ', false);
  await voice.listen();
  hear({ kind: 'speech-started' });
  hear({ kind: 'final', text: 'show me' });
  hear({ kind: 'speech-ended' });
  await rest(5);
  hear({ kind: 'speech-started' });
  hear({ kind: 'partial', text: 'the devices' });
  assert.equal(voice.state().heard, 'show me the devices');
  hear({ kind: 'final', text: 'the devices' });
  hear({ kind: 'speech-ended' });
  assert.deepEqual(sent, []);
  await rest(30);
  assert.deepEqual(sent, ['show me the devices']);
  assert.equal(said[0]?.canceled, true);
  assert.equal(voice.state().heard, '');
});

test('a transcriber that judges turns says when the person is done, and a sound that is no speech is never sent', async () => {
  const { voice, sent, hear } = room({ judgesTurns: true });
  await voice.listen();
  hear({ kind: 'final', text: '[BLANK_AUDIO]' });
  hear({ kind: 'turn-ended' });
  hear({ kind: 'final', text: 'go on' });
  await rest(30);
  assert.deepEqual(sent, []);
  hear({ kind: 'turn-ended' });
  assert.deepEqual(sent, ['go on']);
});

test('the microphone is open only from Talk until it is pressed again, the surface fails, or nobody has spoken for a while', async () => {
  const pressed = room();
  assert.equal(pressed.open(), 0);
  await pressed.voice.listen();
  assert.deepEqual([pressed.open(), pressed.voice.state().listening], [1, 'listening']);
  pressed.voice.rest();
  assert.deepEqual([pressed.open(), pressed.voice.state().listening], [0, 'off']);
  const quiet = room();
  await quiet.voice.listen();
  await rest(120);
  assert.deepEqual([quiet.open(), quiet.voice.state().listening, quiet.voice.state().problem], [0, 'off', 'voice.rested']);
  const taken = room();
  await taken.voice.listen();
  taken.hear({ kind: 'ended', reason: 'mic-taken' } as never);
  assert.deepEqual([taken.voice.state().listening, taken.voice.state().problem], ['off', 'voice.stopped_listening voice.mic_taken']);
  const deaf = room({ deaf: 'The microphone is not allowed.' });
  await deaf.voice.listen();
  assert.deepEqual([deaf.voice.state().listening, deaf.voice.state().problem], ['off', 'voice.no_listening The microphone is not allowed.']);
});

test('of the surfaces talking with the guide, the one the person was heard at sends what they said, and each stops speaking', async () => {
  const { voice, said, sent, hear } = room();
  await voice.listen();
  voice.say('1', 'A long story about decks. ', false);
  await rest(5);
  hear({ kind: 'heard-here', here: false });
  hear({ kind: 'speech-started', atMs: 0 });
  hear({ kind: 'final', utteranceId: 'u', text: 'What is a deck?', startMs: 0, endMs: 900, words: null });
  hear({ kind: 'speech-ended', atMs: 900 });
  await rest(30);
  assert.deepEqual([sent, said[0]?.canceled, voice.state().heard], [[], true, '']);
  hear({ kind: 'heard-here', here: true });
  hear({ kind: 'speech-started', atMs: 2000 });
  hear({ kind: 'final', utteranceId: 'v', text: 'And a panel?', startMs: 2000, endMs: 2900, words: null });
  hear({ kind: 'speech-ended', atMs: 2900 });
  await rest(30);
  assert.deepEqual(sent, ['And a panel?']);
});

test('what is spoken is told as loud as it is heard, silent while it is paused, speaking again once it goes on, and followed no more once it is over', async () => {
  const { voice, said, followed } = room();
  assert.equal(voice.level(), null);
  voice.say('1', 'A deck is a screen.', true);
  await rest(5);
  assert.equal(voice.level(), null, 'a synthesizer that has told nothing is not taken for silent');
  followed[0]?.heard({ frameMs: 10_000, fromMs: 0, loudness: [0.5, 0.5], bands: [[0.5, 0.25], [0.5, 0.25]] });
  assert.deepEqual([voice.state().speaking, voice.level()], [false, { loudness: 0, bands: [0, 0] }]);
  said[0]?.tell({ kind: 'started' });
  assert.deepEqual([voice.state().speaking, voice.level()], [true, { loudness: 0.5, bands: [0.5, 0.25] }]);
  said[0]?.tell({ kind: 'paused', playedMs: 400 });
  assert.deepEqual([voice.state().speaking, voice.level()?.loudness], [false, 0]);
  said[0]?.tell({ kind: 'resumed', playedMs: 400 });
  assert.deepEqual([voice.state().speaking, voice.level()?.loudness], [true, 0.5]);
  assert.equal(followed[0]?.over, false);
  said[0]?.tell({ kind: 'ended', reason: 'finished' });
  assert.deepEqual([voice.state().speaking, followed[0]?.over], [false, true]);
  voice.say('2', 'Another.', true);
  await rest(5);
  voice.hush();
  assert.deepEqual([voice.state().speaking, followed[1]?.over], [false, true]);
});
