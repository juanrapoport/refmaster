export type Version = "A" | "B";

export class AudioComparison {
  readonly duration: number;
  private context: AudioContext;
  private buffers: Record<Version, AudioBuffer>;
  private gains: Record<Version, GainNode>;
  private volume: GainNode;
  private sources: AudioBufferSourceNode[] = [];
  private startedAt = 0;
  private offset = 0;

  constructor(context: AudioContext, buffers: Record<Version, AudioBuffer>) {
    this.context = context;
    this.buffers = buffers;
    this.duration = Math.max(buffers.A.duration, buffers.B.duration);
    this.volume = context.createGain();
    this.volume.connect(context.destination);
    this.gains = { A: context.createGain(), B: context.createGain() };
    this.gains.A.connect(this.volume);
    this.gains.B.connect(this.volume);
    this.select("A");
  }

  get playing() {
    return this.sources.length > 0;
  }

  get position() {
    const elapsed = this.playing ? Math.max(0, this.context.currentTime - this.startedAt) : 0;
    return Math.min(this.duration, this.offset + elapsed);
  }

  play() {
    if (this.playing || this.duration === 0) return;
    if (this.offset >= this.duration) this.offset = 0;
    this.startedAt = this.context.currentTime + 0.02;
    for (const version of ["A", "B"] as const) {
      const buffer = this.buffers[version];
      if (this.offset >= buffer.duration) continue;
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.gains[version]);
      source.start(this.startedAt, this.offset);
      this.sources.push(source);
      if (buffer.duration === this.duration) {
        source.onended = () => {
          this.stop();
          this.offset = this.duration;
        };
      }
    }
  }

  pause() {
    this.offset = this.position;
    this.stop();
  }

  seek(seconds: number) {
    const wasPlaying = this.playing;
    this.stop();
    this.offset = Math.max(0, Math.min(seconds, this.duration));
    if (wasPlaying && this.offset < this.duration) this.play();
  }

  select(version: Version) {
    const now = this.context.currentTime;
    this.gains.A.gain.setValueAtTime(version === "A" ? 1 : 0, now);
    this.gains.B.gain.setValueAtTime(version === "B" ? 1 : 0, now);
  }

  setVolume(volume: number) {
    this.volume.gain.value = volume;
  }

  private stop() {
    for (const source of this.sources) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.sources = [];
  }
}
