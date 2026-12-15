import { Clip, stopClip } from "./clip";
import { useEffect, useRef, useState } from "react";
import { Mic, Square, X, Play, Pause } from "lucide-react";
function duration(ms: number) {
  const sec = Math.floor(ms / 1000);
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}
// A single portable format keeps duration, seeking and backup independent of browser codecs.
function wav(samples: Float32Array) {
  const bytes = new ArrayBuffer(44 + samples.length * 2),
    v = new DataView(bytes);
  const word = (at: number, n: number) => v.setUint16(at, n, true);
  const size = (at: number, n: number) => v.setUint32(at, n, true);
  const text = (at: number, t: string) =>
    new Uint8Array(bytes, at, t.length).set(new TextEncoder().encode(t));
  text(0, "RIFF");
  size(4, bytes.byteLength - 8);
  text(8, "WAVEfmt ");
  size(16, 16);
  word(20, 1);
  word(22, 1);
  size(24, 16000);
  size(28, 32000);
  word(32, 2);
  word(34, 16);
  text(36, "data");
  size(40, samples.length * 2);
  samples.forEach((s, i) =>
    v.setInt16(
      44 + i * 2,
      Math.round(Math.max(-1, Math.min(1, s)) * 32767),
      true,
    ),
  );
  return new File([bytes], "voice.wav", { type: "audio/wav" });
}
export function useVoice(active: boolean) {
  const [file, setFile] = useState<File>(),
    [url, setURL] = useState("");
  const [phase, set] = useState<"idle" | "waiting" | "live">("idle");
  const [elapsed, tick] = useState(0),
    [error, warn] = useState("");
  const stop = useRef<(keep: boolean) => void>(() => {});
  useEffect(() => {
    if (!file) {
      setURL("");
      return;
    }
    const src = URL.createObjectURL(file);
    setURL(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  useEffect(() => {
    const leave = () => stop.current(true);
    const hide = () => {
      if (document.hidden) stop.current(true);
    };
    if (!active) leave();
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hide);
    return () => {
      leave();
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active]);
  async function start() {
    stopClip();
    warn("");
    tick(0);
    set("waiting");
    let context: AudioContext | undefined,
      stream: MediaStream | undefined,
      done = false,
      timer = 0;
    const data = new Float32Array(16000 * 180);
    let n = 0;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      stop.current = () => {};
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      void context?.close();
      if (keep && n) setFile(wav(data.subarray(0, n)));
      else if (keep) warn("没有录到声音，请再试一次。");
      set("idle");
    };
    stop.current = finish;
    try {
      context = new AudioContext({ sampleRate: 16000 });
      await context.resume();
      if (done) return;
      await context.audioWorklet.addModule("/assets/pcm.js");
      if (done) return;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1 },
      });
      if (done) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const node = new AudioWorkletNode(context, "capture");
      node.port.onmessage = ({ data: chunk }: { data: Float32Array }) => {
        if (done) return;
        const count = Math.min(chunk.length, data.length - n);
        data.set(chunk.subarray(0, count), n);
        n += count;
        if (Math.floor((n - count) / 16000) !== Math.floor(n / 16000))
          tick(n / 16);
        if (n === data.length) finish(true);
      };
      stream.getAudioTracks()[0].onended = () => finish(true);
      context
        .createMediaStreamSource(stream)
        .connect(node)
        .connect(context.destination);
      set("live");
      timer = window.setTimeout(() => finish(true), 180000);
    } catch {
      if (!done) {
        finish(false);
        warn("无法录音，请检查麦克风权限或浏览器支持。");
      }
    }
  }
  function clear() {
    setFile(undefined);
    warn("");
  }
  const control = (
    <button
      type="button"
      aria-label="开始录音"
      disabled={!!file || phase !== "idle"}
      onClick={start}
    >
      <Mic size={17} />
      录音
    </button>
  );
  const panel = (
    <>
      {phase !== "idle" && (
        <div className="row voice">
          <span>
            {phase === "waiting"
              ? "等待麦克风许可…"
              : duration(elapsed) + " / 3:00"}
          </span>
          {phase === "live" && (
            <button type="button" onClick={() => stop.current(true)}>
              <Square size={14} />
              停止录音
            </button>
          )}
          <button type="button" onClick={() => stop.current(false)}>
            取消录音
          </button>
        </div>
      )}
      {file && url && (
        <div className="row voice">
          <VoicePlayer
            key={url}
            src={url}
            milliseconds={elapsed}
            preview={file}
          />
          <button type="button" aria-label="移除录音" onClick={clear}>
            <X size={18} />
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
  return { file, clear, control, panel, recording: phase !== "idle" };
}

export function VoicePlayer({
  src,
  milliseconds = 0,
  preview,
}: {
  src: string;
  milliseconds?: number;
  preview?: File;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, seek] = useState(0);
  const [total, setTotal] = useState(milliseconds / 1000);
  const [failed, fail] = useState(false);
  const label = preview ? "试听录音" : "播放录音";
  const [native, useNative] = useState(
    () =>
      typeof AudioContext === "undefined" ||
      (!preview && (!milliseconds || milliseconds > 180000)),
  );
  const [loading, load] = useState(false);
  const [clip] = useState(
    () =>
      new Clip(
        preview ?? src,
        seek,
        (active) => {
          load(false);
          setPlaying(active);
        },
        setTotal,
      ),
  );
  useEffect(() => {
    window.addEventListener("pagehide", clip.dispose);
    return () => {
      window.removeEventListener("pagehide", clip.dispose);
      clip.dispose();
    };
  }, [clip]);
  // Apply the initial seek only when metadata exists. A manual seek or
  // pause/resume must keep its own position.
  const initialSeek = useRef(true);
  function position(audio: HTMLAudioElement) {
    if (initialSeek.current && audio.readyState >= 1) {
      initialSeek.current = false;
      audio.currentTime = 0;
    }
  }
  function finish(audio: HTMLAudioElement) {
    audio.pause();
    initialSeek.current = true;
    setPlaying(false);
    seek(0);
  }
  function lengthOf(audio: HTMLAudioElement) {
    return Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : milliseconds / 1000;
  }
  async function toggle() {
    if (!native) {
      load(true);
      try {
        await clip.toggle();
      } catch {
        clip.dispose();
        useNative(true);
        fail(true);
      }
      return;
    }
    stopClip();
    const audio = ref.current!;
    if (!audio.paused && !audio.ended && !audio.error) {
      audio.pause();
      return;
    }
    fail(false);
    try {
      if (audio.error) {
        initialSeek.current = true;
        audio.load();
      }
      position(audio);
      await audio.play();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        fail(true);
    }
  }
  return (
    <div className="voice player" data-src={src}>
      {native && (
        <audio
          ref={ref}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const audio = e.currentTarget;
            setTotal(lengthOf(audio));
            if (!audio.paused) position(audio);
          }}
          onDurationChange={(e) => setTotal(lengthOf(e.currentTarget))}
          onPlay={(e) => {
            if (e.currentTarget.paused) return;
            position(e.currentTarget);
            document
              .querySelectorAll<HTMLAudioElement>(".player audio")
              .forEach((a) => {
                if (a !== e.currentTarget && !a.paused) a.pause();
              });
          }}
          onPlaying={(e) => {
            const audio = e.currentTarget;
            setPlaying(!audio.paused && !audio.ended);
          }}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => {
            const audio = e.currentTarget;
            if (initialSeek.current) return;
            const end = lengthOf(audio);
            if (audio.ended || (end > 0 && audio.currentTime >= end)) {
              finish(audio);
              return;
            }
            seek(audio.currentTime);
          }}
          onEnded={(e) => finish(e.currentTarget)}
          onError={() => {
            setPlaying(false);
            fail(true);
          }}
        />
      )}
      <button
        type="button"
        aria-label={
          loading
            ? "取消加载录音"
            : playing
              ? "暂停录音"
              : failed
                ? "重试播放"
                : label
        }
        onClick={toggle}
      >
        {loading ? (
          "…"
        ) : playing ? (
          <Pause size={14} fill="currentColor" />
        ) : (
          <Play size={14} fill="currentColor" />
        )}
      </button>
      {failed ? (
        <span role="alert">无法播放，点按重试</span>
      ) : (
        <>
          <input
            type="range"
            aria-label="录音进度"
            aria-valuetext={
              duration(time * 1000) + " / " + duration(total * 1000)
            }
            min="0"
            max={total}
            step="0.01"
            value={time}
            disabled={!total}
            style={{
              backgroundSize:
                (total ? Math.min(100, (time / total) * 100) : 0) +
                "% 2px, 100% 2px",
            }}
            onChange={(e) => {
              const t = e.currentTarget.valueAsNumber;
              if (!native) return clip.seek(t);
              initialSeek.current = false;
              ref.current!.currentTime = t;
              seek(t);
            }}
          />
          <span>
            {time > 0
              ? duration(time * 1000)
              : total > 0 && total < 1
                ? "< 0:01"
                : duration(total * 1000)}
          </span>
        </>
      )}
    </div>
  );
}
