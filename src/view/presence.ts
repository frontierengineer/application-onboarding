import type { Level } from './sound.ts';

// What the guide is doing, for its presence to show.
export type Doing = 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking';

const bandCount = 8;
const points = 72;
const center = 100;
const rippleCount = 2;
const namespace = 'http://www.w3.org/2000/svg';

// How fast it takes up a sound and lets it go, as time constants: up at once, and down as a breath goes.
const riseMilliseconds = 45;
const fallMilliseconds = 190;
// How fast it changes from one thing it does to the next.
const changeMilliseconds = 260;
const settledMilliseconds = 60_000;

interface Ring { radius: number; turn: number; reach: number }
const rings: readonly Ring[] = [
  { radius: 60, turn: 1, reach: 1 },
  { radius: 54, turn: -1.3, reach: 0.85 },
  { radius: 48, turn: 0.8, reach: 0.7 },
  { radius: 41, turn: -0.6, reach: 0.5 },
];

// How much of each way of moving there is, 0 to 1. Speaking without levels is a swell of its own, as no loudness is known.
// `seconds` is how long it has moved, `turned` how far its rings have gone round, which they do while it is busy, and
// `rippled` how many ripples have left it.
export interface Motion { seconds: number; turned: number; rippled: number; loudness: number; bands: number[]; listening: number; hearing: number; thinking: number; swell: number }

export const still = (): Motion => ({ seconds: 0, turned: 0, rippled: 0.2, loudness: 0, bands: Array.from({ length: bandCount }, () => 0), listening: 0, hearing: 0, thinking: 0, swell: 0 });

const toward = (from: number, to: number, elapsed: number, constant: number): number => {
  const next = to + (from - to) * Math.exp(-elapsed / constant);
  return Math.abs(next - to) < 0.002 ? to : next;
};

// The motion `elapsed` milliseconds on, the same however often it is asked.
export function moved(motion: Motion, doing: Doing, level: Level | null, elapsed: number): Motion {
  const sound = (from: number, to: number): number => toward(from, to, elapsed, to > from ? riseMilliseconds : fallMilliseconds);
  const change = (from: number, on: boolean): number => toward(from, on ? 1 : 0, elapsed, changeMilliseconds);
  return {
    seconds: motion.seconds + elapsed / 1000,
    turned: motion.turned + elapsed / 1000 * Math.min(1, 2 * motion.loudness + motion.thinking + motion.swell + 0.4 * motion.listening),
    rippled: motion.rippled + elapsed / 1000 * (0.3 + 0.4 * motion.hearing),
    loudness: sound(motion.loudness, level?.loudness ?? 0),
    bands: motion.bands.map((band, index) => sound(band, level?.bands[index] ?? 0)),
    listening: change(motion.listening, doing === 'listening' || doing === 'hearing'),
    hearing: change(motion.hearing, doing === 'hearing'),
    thinking: change(motion.thinking, doing === 'thinking'),
    swell: change(motion.swell, doing === 'speaking' && level === null),
  };
}

export const atRest = (motion: Motion): boolean => motion.loudness + motion.listening + motion.hearing + motion.thinking + motion.swell === 0 && motion.bands.every((band) => band === 0);

// One ring's outline. Each band bends it into more waves than the one below, so a vowel swells it and an s ripples it.
export function outline(motion: Motion, index: number): string {
  const ring = rings[index] ?? { radius: 0, turn: 0, reach: 0 };
  const { seconds } = motion;
  const swell = motion.swell * (0.45 + 0.35 * Math.sin(seconds * 5.2) + 0.2 * Math.sin(seconds * 8.3));
  const breath = motion.listening * (1.6 + 1.4 * motion.hearing) * Math.sin(seconds * (1.7 + 2.3 * motion.hearing) - index * 0.7);
  const radius = ring.radius + breath + ring.reach * 15 * Math.max(motion.loudness, swell);
  const drift = motion.turned * ring.turn;
  let path = '';
  for (let point = 0; point < points; point += 1) {
    const angle = point / points * 2 * Math.PI;
    let reach = 1.6 * Math.sin(2 * angle + index * 1.9 + drift * 0.9) + 1.1 * Math.sin(3 * angle - index * 1.3 - drift * 0.7);
    for (let band = 0; band < bandCount; band += 1) {
      const waves = band + 2;
      reach += (motion.bands[band] ?? 0) * ring.reach * 11 / Math.sqrt(waves) * Math.sin(waves * angle + index * 2.1 + band * 1.7 + drift * (1.2 + band * 0.25));
    }
    reach += motion.thinking * 5.5 * ring.reach * Math.sin(3 * angle - seconds * 3.4 * Math.sign(ring.turn) + index);
    const at = radius + reach;
    path += `${point === 0 ? 'M' : 'L'}${(center + at * Math.cos(angle)).toFixed(1)} ${(center + at * Math.sin(angle)).toFixed(1)}`;
  }
  return `${path}Z`;
}

// The ripples that leave it while it listens, faster while it hears the person.
export function ripple(motion: Motion, index: number): { radius: number; opacity: number } {
  const gone = (motion.rippled + index / rippleCount) % 1;
  return { radius: 60 + 34 * gone, opacity: motion.listening * (1 - gone) * Math.min(1, gone * 8) * (0.55 + 0.35 * motion.hearing) };
}

export function drawInto(element: HTMLElement, motion: Motion): void {
  for (const [index, shape] of element.querySelectorAll('path').entries()) shape.setAttribute('d', outline(motion, index));
  for (const [index, shape] of element.querySelectorAll('.ripple').entries()) {
    const { radius, opacity } = ripple(motion, index);
    shape.setAttribute('r', radius.toFixed(1));
    shape.setAttribute('opacity', opacity.toFixed(3));
  }
  element.style.setProperty('--loudness', Math.max(motion.loudness, motion.swell * 0.5, motion.hearing * 0.35).toFixed(3));
}

export interface Presence {
  element: HTMLElement;
  // Called whenever what it does may have changed.
  show(doing: Doing): void;
  stop(): void;
}

// The guide, drawn: rings that move with its voice, and that say by their shape whether it listens or thinks. At
// rest and off screen nothing is drawn again, and with reduced motion each thing it does is one still picture.
export function presenceOf(level: () => Level | null): Presence {
  const svg = document.createElementNS(namespace, 'svg');
  svg.setAttribute('viewBox', '0 0 200 200');
  const circle = (name: string, radius: number): SVGCircleElement => {
    const made = document.createElementNS(namespace, 'circle');
    for (const [attribute, value] of Object.entries({ class: name, cx: center, cy: center, r: radius })) made.setAttribute(attribute, String(value));
    return made;
  };
  const gradients = rings.map((_, index) => {
    const gradient = document.createElementNS(namespace, 'radialGradient');
    gradient.id = `presence-${index}`;
    gradient.append(...['0.2', '1'].map((offset) => {
      const stop = document.createElementNS(namespace, 'stop');
      stop.setAttribute('offset', offset);
      return stop;
    }));
    return gradient;
  });
  const shapes = rings.map((_, index) => {
    const shape = document.createElementNS(namespace, 'path');
    shape.setAttribute('fill', `url(#presence-${index})`);
    return shape;
  });
  svg.append(...gradients, circle('glow', 62), ...Array.from({ length: rippleCount }, () => circle('ripple', 60)), ...shapes);
  const element = document.createElement('div');
  element.className = 'presence';
  element.setAttribute('aria-hidden', 'true');
  element.append(svg);

  let doing: Doing = 'idle';
  let motion = still();
  let last: number | null = null;
  let drawing = 0;
  let visible = true;

  const draw = (): void => drawInto(element, motion);
  const unmoving = (): boolean => Number.parseFloat(getComputedStyle(element).getPropertyValue('--frontier-duration-page')) === 0;
  const frame = (now: number): void => {
    const elapsed = last === null ? 0 : Math.min(100, now - last);
    last = now;
    motion = moved(motion, doing, doing === 'speaking' ? level() : null, elapsed);
    draw();
    drawing = 0;
    if (doing === 'idle' && atRest(motion)) last = null;
    else go();
  };
  const go = (): void => {
    if (drawing !== 0 || !visible) return;
    if (unmoving()) {
      motion = { ...moved(still(), doing, null, settledMilliseconds), seconds: 0, turned: 0, rippled: 0.2 };
      last = null;
      draw();
      return;
    }
    drawing = requestAnimationFrame(frame);
  };
  const seen = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting === true;
    if (visible) { last = null; go(); }
    else { cancelAnimationFrame(drawing); drawing = 0; }
  });
  seen.observe(element);
  draw();

  return {
    element,
    show(now) {
      if (now === doing) return;
      doing = now;
      element.dataset['doing'] = now;
      go();
    },
    stop() {
      seen.disconnect();
      visible = false;
      cancelAnimationFrame(drawing);
    },
  };
}
