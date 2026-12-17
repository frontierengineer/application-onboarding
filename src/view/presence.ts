import type { Level } from './sound.ts';

// What the guide is doing, for its presence to show.
export type Doing = 'idle' | 'listening' | 'hearing' | 'thinking' | 'speaking';

// The presence's four measures of the voice, as its shader reads them: the voice's body (750 to 1900 Hz), its pitch
// (to 375 Hz), its consonants (2.2 to 8.6 kHz) and its air (above 9 kHz), as the analyser it was tuned with measured
// them, summed over the bins it sampled and scaled as it scaled them.
export type Spectrum = readonly [body: number, pitch: number, consonants: number, air: number];

// Each measure from a constant, the loudness and the eight bands, fitted to what that analyser gave for the same
// Kokoro speech: on four utterances they explain 60 to 80 percent of how it moved, with the same mean and peak.
const fitted: readonly (readonly number[])[] = [
  [0.15, 0.82, 0, -0.21, -0.24, 0.2, 0.32, 0.25, 0, -0.13],
  [0.38, 1.1, 0.13, -0.34, 0.02, -0.03, -0.04, 0.08, 0.12, -0.28],
  [0.09, 0.39, -0.02, -0.09, -0.13, -0.09, 0.03, 0.05, 0.09, 0.53],
  [0.01, 0.09, -0.02, -0.04, 0.03, -0.01, -0.02, 0, -0.08, 0.15],
];

export function spectrumOf(level: Level | null): Spectrum {
  const heard = [1, level?.loudness ?? 0, ...level?.bands ?? []];
  if (heard.slice(1).every((value) => value === 0)) return [0, 0, 0, 0];
  const [body = 0, pitch = 0, consonants = 0, air = 0] = fitted.map((weights) => Math.max(0, weights.reduce((sum, weight, index) => sum + weight * (heard[index] ?? 0), 0)));
  return [body, pitch, consonants, air];
}

// How much of each thing it does there is, 0 to 1, and how far its time has run: faster while it thinks.
export interface Motion { time: number; spectrum: Spectrum; thinking: number; listening: number; hearing: number }

export const still = (): Motion => ({ time: 0, spectrum: [0, 0, 0, 0], thinking: 0, listening: 0, hearing: 0 });

// As fast as the analyser the shader was tuned with took up a sound and let it go, and how fast it changes from one
// thing it does to the next.
const riseMilliseconds = 30;
const fallMilliseconds = 100;
const changeMilliseconds = 300;

const toward = (from: number, to: number, elapsed: number, constant: number): number => {
  const next = to + (from - to) * Math.exp(-elapsed / constant);
  return Math.abs(next - to) < 0.002 ? to : next;
};

// How long it has thought in `elapsed` milliseconds, as it goes from thinking `from` toward `to`.
const thought = (from: number, to: number, elapsed: number): number => to * elapsed + (from - to) * changeMilliseconds * (1 - Math.exp(-elapsed / changeMilliseconds));

// The motion `elapsed` milliseconds on, the same however often it is asked.
export function moved(motion: Motion, doing: Doing, level: Level | null, elapsed: number): Motion {
  const heard = spectrumOf(doing === 'speaking' ? level : null);
  const change = (from: number, on: boolean): number => toward(from, on ? 1 : 0, elapsed, changeMilliseconds);
  return {
    time: motion.time + (elapsed + 1.5 * thought(motion.thinking, doing === 'thinking' ? 1 : 0, elapsed)) / 1000,
    spectrum: motion.spectrum.map((from, index) => {
      const to = heard[index] ?? 0;
      return toward(from, to, elapsed, to > from ? riseMilliseconds : fallMilliseconds);
    }) as unknown as Spectrum,
    thinking: change(motion.thinking, doing === 'thinking'),
    listening: change(motion.listening, doing === 'listening' || doing === 'hearing'),
    hearing: change(motion.hearing, doing === 'hearing'),
  };
}

const vertex = `#version 300 es
in vec2 p;
void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

// The owner's presence from the first Frontier, as it was tuned. It reads the voice from `levels` in place of an
// analyser's spectrum, and `doing` brightens its core while it listens and its rings while it thinks.
const fragment = `#version 300 es
precision highp float;
out vec4 fragColorOut;

uniform vec3 iResolution;
uniform float iTime;
uniform vec4 levels;
uniform vec3 doing;

#define PI 3.141592657

float time;
vec4 fft;

float sinRad(float a, float r) {
  float s = (8. * a) + time;
  return r * (1. + (.25 * fft.x * sin(s)));
}

float sinRingImpl(float d, float a, float r, float w) {
  float rMin = sinRad(a, r);
  float rMax = sinRad(a, r * w);
  if ((d >= rMin - .001) && (d <= rMax + .001)) return 1.;
  return (.001 / abs(d - rMin)) + (.001 / abs(d - rMax));
}

float sinRing(float d, float a, float r, float w) {
  return sinRingImpl(d, a, r, w) + sinRingImpl(d, a + PI / 8., r, w);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec3 col = vec3(0);
  vec2 uv = ((2. * fragCoord) - iResolution.xy) / max(iResolution.x, iResolution.y);
  time = 2. * iTime;
  float a = atan(uv.x, uv.y);
  float d = (uv.x * uv.x) + (uv.y * uv.y);
  float p, s, amplitude, color;
  fft = levels;

  for (float n = 0.; n < 8.; n++) {
    p = (0.05 * time) + ((n * PI) / 4.);
    s = smoothstep(-.9, 0., -cos(p));
    color = a + p + time;
    amplitude = (1. - (.5 * s)) * sinRing(d, (-1. + 2. * mod(n, 2.)) * a, .9 * (1. + .999 * sin(p)), 1. + 1.5 * s);
    col += amplitude * (.1 + .12 * doing.x + .9 * fft.zyw) * vec3(sin(color), sin(color + PI / 3.), sin(color + 2. * PI / 3.));
  }

  col *= col;
  col += vec3(.033 / abs(d) * (.2 + .25 * doing.y + .3 * doing.z + .8 * fft.y));
  col = pow(col, vec3(.4545));
  fragColor = vec4(col, 1.0);
}

void main(){ mainImage(fragColorOut, gl_FragCoord.xy); }`;

const fullScreenTriangle = new Float32Array([-1, -1, 3, -1, -1, 3]);

type Draw = (motion: Motion) => void;

function drawerOf(canvas: HTMLCanvasElement, warn: (message: string) => void): Draw | null {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
  if (gl === null) return null;
  const compiled = (type: number, source: string): WebGLShader | null => {
    const shader = gl.createShader(type);
    if (shader === null) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) === true) return shader;
    warn(`The guide's presence is not drawn, as its shader did not compile: ${gl.getShaderInfoLog(shader) ?? ''}`);
    return null;
  };
  const shaders = [compiled(gl.VERTEX_SHADER, vertex), compiled(gl.FRAGMENT_SHADER, fragment)];
  const program = gl.createProgram();
  if (shaders.includes(null)) return null;
  for (const shader of shaders) if (shader !== null) gl.attachShader(program, shader);
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    warn(`The guide's presence is not drawn, as its shader did not link: ${gl.getProgramInfoLog(program) ?? ''}`);
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, fullScreenTriangle, gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const [resolution, time, levels, doing] = ['iResolution', 'iTime', 'levels', 'doing'].map((name) => gl.getUniformLocation(program, name));
  return (motion) => {
    const scale = Math.min(2, globalThis.devicePixelRatio || 1);
    const [width, height] = [Math.max(1, Math.floor(canvas.clientWidth * scale)), Math.max(1, Math.floor(canvas.clientHeight * scale))];
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    gl.uniform3f(resolution ?? null, width, height, 1);
    gl.uniform1f(time ?? null, motion.time);
    gl.uniform4f(levels ?? null, ...motion.spectrum);
    gl.uniform3f(doing ?? null, motion.thinking, motion.listening, motion.hearing);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

export interface Presence {
  element: HTMLElement;
  // Called whenever what it does may have changed.
  show(doing: Doing): void;
  stop(): void;
}

// The guide, drawn: rings that turn and swell with its voice. Nothing is drawn while its deck is not shown, and with
// reduced motion it is one still picture of what it does. Where WebGL 2 is not there it is not shown.
export function presenceOf(level: () => Level | null, warn: (message: string) => void): Presence {
  const canvas = document.createElement('canvas');
  const element = document.createElement('div');
  element.className = 'presence';
  element.setAttribute('aria-hidden', 'true');
  element.append(canvas);

  let doing: Doing = 'idle';
  let motion: Motion = { ...still(), time: 6 };
  let last: number | null = null;
  let drawing = 0;
  let visible = false;
  let draw = drawerOf(canvas, warn);
  element.hidden = draw === null;

  const unmoving = (): boolean => Number.parseFloat(getComputedStyle(element).getPropertyValue('--frontier-duration-page')) === 0;
  const frame = (now: number): void => {
    drawing = 0;
    if (!visible || draw === null) return;
    if (unmoving()) {
      motion = moved({ ...motion, time: 6 }, doing, null, 60_000);
      motion = { ...motion, time: 6 };
      last = null;
      draw(motion);
      return;
    }
    const elapsed = last === null ? 0 : Math.min(100, now - last);
    last = now;
    motion = moved(motion, doing, doing === 'speaking' ? level() : null, elapsed);
    draw(motion);
    drawing = requestAnimationFrame(frame);
  };
  const go = (): void => {
    if (drawing === 0 && visible) drawing = requestAnimationFrame(frame);
  };
  const halt = (): void => {
    cancelAnimationFrame(drawing);
    drawing = 0;
    last = null;
  };
  const seen = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting === true;
    if (visible) go();
    else halt();
  });
  seen.observe(element);
  canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); halt(); draw = null; });
  canvas.addEventListener('webglcontextrestored', () => { draw = drawerOf(canvas, warn); element.hidden = draw === null; go(); });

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
      halt();
    },
  };
}
