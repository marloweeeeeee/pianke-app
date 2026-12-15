// Keep at most one short recording decoded. Long imports use native streaming.
let current: Clip | undefined;

export class Clip {
  private restoreSession?: () => void;
  private context?: AudioContext;
  private buffer?: AudioBuffer;
  private source?: AudioBufferSourceNode;
  private request?: AbortController;
  private frame = 0;
  private offset = 0;
  private started = 0;

  constructor(
    private url: string | File,
    private update: (time: number) => void,
    private playing: (active: boolean) => void,
    private duration: (seconds: number) => void,
  ) {}

  private time() {
    return this.source && this.context
      ? Math.min(
          this.buffer!.duration,
          this.offset + this.context.currentTime - this.started,
        )
      : this.offset;
  }
  pause = () => {
    this.request?.abort();
    this.request = undefined;
    this.offset = this.time();
    cancelAnimationFrame(this.frame);
    if (this.source) {
      this.source.onended = null;
      this.source.stop();
      this.source.disconnect();
      this.source = undefined;
    }
    this.restoreSession?.();
    this.restoreSession = undefined;
    this.playing(false);
    this.update(this.offset);
  };
  dispose = () => {
    this.pause();
    if (current === this) current = undefined;
    if (this.context) {
      this.context.onstatechange = null;
      void this.context.close();
    }
    this.buffer = undefined;
    this.context = undefined;
  };
  seek(seconds: number) {
    const active = !!this.source;
    if (active) this.pause();
    this.offset = seconds;
    this.update(seconds);
    if (active) {
      this.selectSession();
      this.start();
    }
  }
  private selectSession() {
    // Safari may otherwise route Web Audio as ambient sound.
    const session = (
      navigator as Navigator & { audioSession?: { type: string } }
    ).audioSession;
    if (!session || session.type !== "auto") return;
    try {
      session.type = "playback";
      this.restoreSession = () => {
        if (session.type === "playback") session.type = "auto";
      };
    } catch {
      /* Optional platform routing hint. */
    }
  }
  private start() {
    const ctx = this.context!,
      buffer = this.buffer!;
    if (this.offset >= buffer.duration) this.offset = 0;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.onended = () => {
      if (this.source !== source) return;
      this.pause();
      this.seek(0);
    };
    this.started = ctx.currentTime;
    source.start(0, this.offset);
    this.source = source;
    this.playing(true);
    const tick = () => {
      if (this.source !== source) return;
      this.update(this.time());
      this.frame = requestAnimationFrame(tick);
    };
    tick();
  }
  async toggle() {
    if (this.source || this.request) {
      this.pause();
      return;
    }
    if (current !== this) current?.dispose();
    current = this;
    document.querySelectorAll("audio").forEach((a) => {
      if (!a.paused) a.pause();
    });
    const request = (this.request = new AbortController());
    const { signal } = request;
    // User activation must be consumed before awaiting any network work.
    this.selectSession();
    const ctx = (this.context ??= new AudioContext());
    ctx.onstatechange = () => {
      if (ctx.state !== "running" && this.source) this.pause();
    };
    const resume = ctx.resume();
    const decode = async () => {
      if (this.buffer) return this.buffer;
      if (this.url instanceof File)
        return ctx.decodeAudioData(await this.url.arrayBuffer());
      const response = await fetch(this.url, { signal });
      if (!response.ok) throw Error("audio unavailable");
      const bytes = await response.arrayBuffer();
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
      return ctx.decodeAudioData(bytes);
    };
    const result = await Promise.all([decode(), resume]).catch((error) => {
      if (!signal.aborted) throw error;
    });
    if (!result) return;
    const [buffer] = result;
    if (signal.aborted) return;
    if (ctx.state !== "running") throw Error("audio interrupted");
    this.request = undefined;
    this.buffer = buffer;
    this.duration(buffer.duration);
    this.start();
  }
}
export function stopClip() {
  current?.dispose();
}
