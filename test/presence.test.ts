import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Doing, type Motion, atRest, moved, outline, ripple, still } from '../src/view/presence.ts';
import { type Level, Sound } from '../src/view/sound.ts';

const loud: Level = { loudness: 0.8, bands: [0.8, 0.7, 0.6, 0.4, 0.3, 0.2, 0.1, 0.1] };
const silent: Level = { loudness: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0] };
const after = (doing: Doing, level: Level | null, milliseconds: number, from: Motion = still(), step = 16): Motion => {
  let motion = from;
  for (let passed = 0; passed < milliseconds; passed += step) motion = moved(motion, doing, level, step);
  return motion;
};
const radii = (motion: Motion, ring = 0): number[] => [...outline(motion, ring).matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((each) => Math.hypot(Number(each[1]) - 100, Number(each[2]) - 100));
const widest = (motion: Motion): number => Math.max(...radii(motion));

test('the sound at a moment is between the frames it falls in, from where the utterance says it is', () => {
  const sound = new Sound();
  assert.equal(sound.level(0), null);
  sound.add({ frameMs: 40, loudness: [0, 1], bands: [[0], [1]] });
  sound.add({ frameMs: 40, loudness: [0.5], bands: [[0.5]] });
  sound.heard(0, true, 1000);
  assert.deepEqual([sound.level(1000), sound.level(1020), sound.level(1040), sound.level(1060)].map((level) => level?.loudness), [0, 0.5, 1, 0.75]);
  sound.heard(40, false, 1060);
  assert.deepEqual(sound.level(5000), { loudness: 0, bands: [0] });
  sound.heard(40, true, 6000);
  assert.deepEqual([sound.level(6000), sound.level(9000)], [{ loudness: 1, bands: [1] }, { loudness: 0, bands: [0] }]);
});

test('it grows with the voice at once, falls back as a breath goes, and comes to rest', () => {
  const speaking = after('speaking', loud, 160);
  assert.ok(widest(speaking) > widest(still()) + 12, `${widest(speaking)} beside ${widest(still())}`);
  const falling = after('speaking', silent, 160, speaking);
  assert.ok(falling.loudness > 0.2 && falling.loudness < speaking.loudness);
  assert.equal(atRest(falling), false);
  assert.equal(atRest(after('idle', null, 3000, falling)), true);
});

test('it moves as far in a second however often it is drawn', () => {
  const [often, seldom] = [after('speaking', loud, 960, still(), 8), after('speaking', loud, 960, still(), 48)];
  assert.ok(Math.abs(often.loudness - seldom.loudness) < 0.01);
  assert.ok(Math.abs(often.seconds - seldom.seconds) < 0.001);
});

test('each thing it does looks its own way, even standing still', () => {
  const settled = (doing: Doing): Motion => ({ ...moved(still(), doing, null, 60_000), seconds: 0, turned: 0, rippled: 0.2 });
  const looks = (['idle', 'listening', 'thinking', 'speaking'] as const).map((doing) => `${outline(settled(doing), 0)} ${ripple(settled(doing), 0).opacity.toFixed(2)}`);
  assert.equal(new Set(looks).size, looks.length);
  assert.deepEqual([ripple(settled('idle'), 0).opacity, ripple(settled('listening'), 0).opacity > 0.3], [0, true]);
});

test('with a synthesizer that does not say how loud it is, it still shows that it speaks', () => {
  assert.ok(widest(after('speaking', null, 800)) > widest(still()) + 2);
});
