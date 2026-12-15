import { MapPin, CornerDownRight } from "lucide-react";
import { type Entry, photoURL } from "./api";
import { VoicePlayer } from "./voice";
import { Photos } from "./photos";

// Quoted entries share the reader without management actions or nested quotes.
export function Content({ entry }: { entry: Entry }) {
  return (
    <>
      {entry.body && (
        <p>
          {entry.body.split(/(https?:\/\/[^\s<>"，。！？]+)/g).map((s, i) =>
            i % 2 ? (
              <a key={i} href={s} target="_blank" rel="noopener noreferrer">
                {s}
              </a>
            ) : (
              s
            ),
          )}
        </p>
      )}
      <Photos urls={entry.photos.map(photoURL)} />
      {entry.videos?.map((uid) => (
        <video
          key={uid}
          style={{ maxWidth: "100%" }}
          controls
          playsInline
          preload="none"
          aria-label="动态照片视频"
          src={"/api/motion/" + uid}
        />
      ))}
      {entry.audio && (
        <VoicePlayer
          key={entry.audio}
          src={"/api/audio/" + entry.audio}
          milliseconds={entry.duration}
        />
      )}
      {entry.place && (
        <small className="place">
          <MapPin size={13} />
          {entry.place.name}
        </small>
      )}
    </>
  );
}
export function Reference({
  entry,
  cancel,
}: {
  entry?: Entry;
  cancel?: () => void;
}) {
  if (!entry) return <blockquote>原记录已删除</blockquote>;
  const created = new Date(entry.created * 1000);
  return (
    <blockquote aria-label="引用的原记录">
      <div className="row">
        <time dateTime={created.toISOString()}>
          <CornerDownRight size={14} aria-hidden="true" />
          {created.toLocaleString("zh-CN", {
            year: "numeric",
            month: "long",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
        </time>
        {cancel && (
          <button type="button" onClick={cancel}>
            取消引用
          </button>
        )}
      </div>
      <Content entry={entry} />
    </blockquote>
  );
}
