// How loud an utterance is while it is heard. Its levels come ahead of the sound, so the utterance's own events say
// where in them the sound is.
import type { Methods } from '../../../application';

// The frames from fromMs of the utterance's audio on, one for every frameMs of it.
export interface Levels { frameMs: number; fromMs: number; loudness: number[]; bands: number[][] }
export interface Level { loudness: number; bands: readonly number[] }

// How long after levels that were lost could not be followed again they are asked for once more.
const AGAIN_MS = 1000;

// Follows how loud the utterance is, as the application that speaks it tells, and answers what to call to leave.
// Levels lost while the connection dropped are followed again, which tells them from the utterance's start once
// more; those whose synthesizer ended them, as once the utterance is over, are not.
export async function followLevels(
  methods: Methods,
  utterance: { applicationId: string; id: string },
  heard: (levels: Levels) => void,
  later: (ms: number, run: () => void) => () => void = (ms, run) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); },
): Promise<() => void> {
  let left = false;
  let leave: () => void = () => undefined;
  const open = async (after: boolean): Promise<void> => {
    const followed = await methods.subscribe<Levels>(utterance.applicationId, 'follow-levels', { id: utterance.id }, (levels) => { if (!left) heard(levels); });
    if (left) {
      if (followed.ok) followed.value.unsubscribe();
      return;
    }
    if (!followed.ok) {
      if (after && ('unavailable' in followed || followed.retriable)) leave = later(AGAIN_MS, () => void open(true));
      return;
    }
    leave = () => followed.value.unsubscribe();
    followed.value.onLost?.((failure) => { if (!left && failure.retriable) void open(true); });
  };
  await open(false);
  return () => {
    left = true;
    leave();
  };
}

export class Sound {
  private frameMs = 1;
  private readonly loudness: number[] = [];
  private readonly bands: number[][] = [];
  private at = 0;
  private since: number | null = null;

  add(levels: Levels): void {
    this.frameMs = levels.frameMs;
    const from = Math.round(levels.fromMs / levels.frameMs);
    this.loudness.length = Math.min(this.loudness.length, from);
    this.bands.length = Math.min(this.bands.length, from);
    while (this.bands.length < from) {
      this.loudness.push(0);
      this.bands.push([]);
    }
    this.loudness.push(...levels.loudness);
    this.bands.push(...levels.bands);
  }

  // It is heard from playedMs on, or stands still there.
  heard(playedMs: number, playing: boolean, now: number): void {
    this.at = playedMs;
    this.since = playing ? now : null;
  }

  // Null where the synthesizer tells nobody how loud it is, and until it does.
  level(now: number): Level | null {
    const [known] = this.bands;
    if (known === undefined) return null;
    if (this.since === null) return { loudness: 0, bands: known.map(() => 0) };
    const frame = (this.at + now - this.since) / this.frameMs;
    const index = Math.floor(frame);
    const between = (from = 0, to = 0): number => from + (to - from) * (frame - index);
    return { loudness: between(this.loudness[index], this.loudness[index + 1]), bands: known.map((_, band) => between(this.bands[index]?.[band], this.bands[index + 1]?.[band])) };
  }
}
