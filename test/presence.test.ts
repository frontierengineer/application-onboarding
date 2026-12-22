import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Doing, type Motion, moved, spectrumOf, still } from '../src/view/presence.ts';
import type { Failure, Methods, Result, Subscription, Unavailable } from '../../application';
import { type Level, type Levels, followLevels, Sound } from '../src/view/sound.ts';

const loud: Level = { loudness: 0.8, bands: [0.8, 0.7, 0.6, 0.6, 0.5, 0.5, 0.4, 0.3] };
const silent: Level = { loudness: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0] };
const after = (doing: Doing, level: Level | null, milliseconds: number, from: Motion = still(), step = 16): Motion => {
  let motion = from;
  for (let passed = 0; passed < milliseconds; passed += step) motion = moved(motion, doing, level, step);
  return motion;
};
const near = (actual: readonly number[], expected: readonly number[]): void => {
  assert.ok(actual.every((value, index) => Math.abs(value - (expected[index] ?? NaN)) < 0.01), `${actual.join(', ')} beside ${expected.join(', ')}`);
};

test('the sound at a moment is between the frames it falls in, from where the utterance says it is', () => {
  const sound = new Sound();
  assert.equal(sound.level(0), null);
  sound.add({ frameMs: 40, fromMs: 0, loudness: [0, 1], bands: [[0], [1]] });
  sound.add({ frameMs: 40, fromMs: 80, loudness: [0.5], bands: [[0.5]] });
  sound.heard(0, true, 1000);
  assert.deepEqual([sound.level(1000), sound.level(1020), sound.level(1040), sound.level(1060)].map((level) => level?.loudness), [0, 0.5, 1, 0.75]);
  sound.heard(40, false, 1060);
  assert.deepEqual(sound.level(5000), { loudness: 0, bands: [0] });
  sound.heard(40, true, 6000);
  assert.deepEqual([sound.level(6000), sound.level(9000)], [{ loudness: 1, bands: [1] }, { loudness: 0, bands: [0] }]);
});

test('silence is no voice, and the loudest voice comes to about what the analyser gave at its loudest', () => {
  near(spectrumOf(null), [0, 0, 0, 0]);
  near(spectrumOf(silent), [0, 0, 0, 0]);
  near(spectrumOf({ loudness: 1, bands: [1, 1, 1, 1, 1, 1, 1, 1] }), [1.16, 1.14, 0.85, 0.11]);
  assert.ok(spectrumOf({ loudness: 0.4, bands: [0, 0, 0, 0, 0, 0, 0, 1] })[2] > spectrumOf({ loudness: 0.4, bands: [1, 0, 0, 0, 0, 0, 0, 0] })[2], 'an s brings out its consonants');
});

test('it takes up the voice at once and lets it go about as fast, only while it speaks', () => {
  const speaking = after('speaking', loud, 160);
  near(speaking.spectrum, spectrumOf(loud));
  assert.ok(after('speaking', silent, 80, speaking).spectrum[0] < speaking.spectrum[0] * 0.5);
  near(after('idle', loud, 160).spectrum, [0, 0, 0, 0]);
});

test('its time runs faster while it thinks, and as far in a second however often it is drawn', () => {
  assert.ok(Math.abs(after('idle', null, 1008).time - 1.008) < 0.001);
  assert.ok(after('thinking', null, 3000).time > 6);
  const [often, seldom] = [after('thinking', null, 960, still(), 8), after('thinking', null, 960, still(), 48)];
  assert.ok(Math.abs(often.time - seldom.time) < 0.02 && Math.abs(often.thinking - seldom.thinking) < 0.01);
});

test('listening and hearing come and go', () => {
  const hearing = after('hearing', null, 2000);
  assert.deepEqual([hearing.listening, hearing.hearing], [1, 1]);
  const listening = after('listening', null, 2000, hearing);
  assert.deepEqual([listening.listening, listening.hearing], [1, 0]);
  assert.deepEqual([after('idle', null, 3000, listening).listening], [0]);
});

test('levels told again from an earlier moment take the place of those held from there on', () => {
  const sound = new Sound();
  sound.add({ frameMs: 40, fromMs: 0, loudness: [1, 1, 1], bands: [[1], [1], [1]] });
  sound.add({ frameMs: 40, fromMs: 40, loudness: [0.5, 0.5], bands: [[0.5], [0.5]] });
  sound.heard(0, true, 0);
  assert.deepEqual([sound.level(0)?.loudness, sound.level(40)?.loudness, sound.level(80)?.loudness, sound.level(120)?.loudness], [1, 0.5, 0.5, 0]);
});

test('levels whose subscription is lost are followed again while the loss can be tried again, a second later where that was refused for now, and no more once left', async () => {
  const asked: { heard: (levels: Levels) => void; left: boolean; lost: (failure: Failure) => void }[] = [];
  let answer: Failure | Unavailable | null = null;
  const waits: { ms: number; run: () => void }[] = [];
  const methods = {
    subscribe: async (_applicationId: string, _methodId: string, _input: unknown, heard: (levels: Levels) => void): Promise<Result<Subscription>> => {
      if (answer !== null) { asked.push({ heard, left: true, lost: () => undefined }); return answer; }
      const one = { heard, left: false, lost: (_failure: Failure): void => undefined };
      asked.push(one);
      return { ok: true, value: { unsubscribe: () => { one.left = true; }, onLost: (lost) => { one.lost = lost; } } };
    },
  } as unknown as Methods;
  const later = (ms: number, run: () => void): (() => void) => { const wait = { ms, run }; waits.push(wait); return () => { waits.splice(waits.indexOf(wait), 1); }; };
  const settled = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
  const dropped: Failure = { ok: false, message: 'The connection dropped.', retriable: true };
  const heard: Levels[] = [];
  const unfollow = await followLevels(methods, { applicationId: 'github.com/acme/voice', id: 'said-1' }, (levels) => heard.push(levels), later);
  assert.equal(asked.length, 1);
  asked[0]?.lost(dropped);
  await settled();
  assert.equal(asked.length, 2, 'followed again at once');
  asked[1]?.heard({ frameMs: 40, fromMs: 0, loudness: [1], bands: [[1]] });
  assert.equal(heard.length, 1);
  answer = { ok: false, unavailable: true, message: 'Speech is starting.' };
  asked[1]?.lost(dropped);
  await settled();
  assert.deepEqual([asked.length, waits.map((wait) => wait.ms)], [3, [1000]]);
  answer = null;
  waits[0]?.run();
  await settled();
  assert.equal(asked.length, 4);
  asked[3]?.lost({ ok: false, message: 'The utterance is over.', retriable: false });
  await settled();
  assert.equal(asked.length, 4, 'a loss that cannot be tried again is left');

  const again = await followLevels(methods, { applicationId: 'github.com/acme/voice', id: 'said-2' }, () => undefined, later);
  again();
  assert.equal(asked[4]?.left, true);
  asked[4]?.lost(dropped);
  await settled();
  assert.equal(asked.length, 5, 'nothing is followed once left');
  unfollow();
});
