// How loud an utterance is while it is heard. Its levels come ahead of the sound, so the utterance's own events say
// where in them the sound is.
export interface Levels { frameMs: number; loudness: number[]; bands: number[][] }
export interface Level { loudness: number; bands: readonly number[] }

export class Sound {
  private frameMs = 1;
  private readonly loudness: number[] = [];
  private readonly bands: number[][] = [];
  private at = 0;
  private since: number | null = null;

  add(levels: Levels): void {
    this.frameMs = levels.frameMs;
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
