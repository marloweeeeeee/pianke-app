import { useModal } from "./modal";
import { createPortal } from "react-dom";
import { useCities } from "./cities";
import { useState, useEffect, useRef, useMemo, lazy, Suspense } from "react";
import { MapPin, Search, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request, type Place, type Session } from "./api";
const MapView = lazy(() =>
  import("./map").catch(() => ({
    default: () => <p>地图暂时无法加载，请刷新重试。</p>,
  })),
);
export type Point = Place & { count: number; anchor: string };
export function PlaceEditor({ change }: { change: (p: Place) => void }) {
  const [editing, edit] = useState(false);
  const session = useQueryClient().getQueryData<Session>(["session"]);
  const online = session?.maps?.amap;
  return (
    <>
      <button
        type="button"
        aria-label="选择地点"
        title={online ? "定位并通过高德查找附近地点" : "定位并查看附近城市"}
        onClick={() => edit(true)}
      >
        <MapPin size={17} />
        地点
      </button>
      {editing &&
        createPortal(
          <Picker
            csrf={online ? session.csrf : undefined}
            close={() => edit(false)}
            save={(p) => {
              change(p);
              edit(false);
            }}
          />,
          document.body,
        )}
    </>
  );
}

function distance(a: Place, b: Place) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// A single tap requests one fix. No background tracking or per-keystroke network calls.
function Picker({
  csrf,
  close,
  save,
}: {
  csrf?: string;
  close: () => void;
  save: (p: Place) => void;
}) {
  const dialog = useModal(true);
  const [here, at] = useState<Place>();
  const [nearby, near] = useState<Place[]>([]);
  const [term, type] = useState("");
  const [results, show] = useState<Place[]>([]);
  const [message, report] = useState("定位中…");
  const [notice, say] = useState("");
  const ticket = useRef(0);
  const { data: cities, error, refetch } = useCities();
  useEffect(() => {
    let live = true;
    const failed = () => {
      if (live) report("定位未成功，请搜索地点。");
    };
    if (!navigator.geolocation) {
      failed();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        if (!live) return;
        const p = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          name: "当前位置",
        };
        at(p);
        if (!csrf) {
          report("");
          return;
        }
        report("正在查找附近地点…");
        try {
          const { default: g } = await import("gcoord");
          if (!live) return;
          const point = g.transform(
            [p.longitude, p.latitude],
            g.WGS84,
            g.GCJ02,
          );
          const items = await request<Place[]>("map/places", csrf, {
            kind: "around",
            point,
          });
          if (!live) return;
          near(
            items
              .map((item) => convert(item, g))
              .sort((a, b) => distance(p, a) - distance(p, b)),
          );
          report(items.length ? "" : "附近没有匹配地点，可以搜索。");
        } catch {
          if (live) report("附近地点暂时不可用，可以搜索城市。");
        }
      },
      failed,
      { timeout: 10000 },
    );
    return () => {
      live = false;
      ticket.current++;
    };
  }, [csrf]);
  const q = term.trim();
  async function search() {
    if (!csrf || !q) return;
    const id = ++ticket.current;
    say("正在搜索…");
    show([]);
    try {
      const { default: g } = await import("gcoord");
      if (ticket.current !== id) return;
      const items = await request<Place[]>("map/places", csrf, {
        kind: "text",
        term: q,
      });
      if (ticket.current !== id) return;
      show(items.map((item) => convert(item, g)));
      say(items.length ? "" : "没有找到匹配地点。");
    } catch {
      if (ticket.current === id) say("搜索暂时不可用，可选择离线城市。");
    }
  }
  const local = useMemo(() => {
    const list = (cities ?? [])
      .filter(([, name, latin]) =>
        q
          ? name.includes(q) || latin.toLowerCase().includes(q.toLowerCase())
          : here && !csrf,
      )
      .map(([, name, , latitude, longitude]) => ({
        name,
        latitude,
        longitude,
      }));
    if (!q && here)
      return list
        .filter((p) => distance(p, here) < 50000)
        .sort((a, b) => distance(a, here) - distance(b, here))
        .slice(0, 5);
    return list.slice(0, 6);
  }, [cities, q, here, csrf]);
  function choice(p: Place, i: number, localCity = false) {
    const meters = here ? distance(here, p) : null;
    const detail = localCity
      ? "城市中心"
      : p === here
        ? ""
        : meters === null
          ? ""
          : meters < 1000
            ? "约 " + Math.max(10, Math.round(meters / 10) * 10) + " 米"
            : "约 " + (meters / 1000).toFixed(1) + " 公里";
    return (
      <button
        className="cityChoice"
        key={i}
        type="button"
        aria-label={p.name}
        onClick={() => save(p)}
      >
        <MapPin size={16} />
        <span>
          {p.name}
          {detail && <small>{detail}</small>}
        </span>
      </button>
    );
  }
  return (
    <dialog
      ref={dialog}
      className="location"
      aria-label="选择地点"
      onCancel={close}
    >
      <div className="row">
        <h2>选择地点</h2>
        <button type="button" aria-label="关闭地点选择" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void search();
        }}
      >
        <input
          type="search"
          aria-label="搜索地点"
          placeholder={csrf ? "搜索城市或地点" : "搜索城市"}
          maxLength={80}
          value={term}
          onChange={(e) => {
            ticket.current++;
            type(e.target.value);
            show([]);
            say("");
          }}
        />
        {csrf && (
          <button type="submit" disabled={!q}>
            <Search size={16} />
            搜索
          </button>
        )}
      </form>
      <small>{q ? "搜索结果" : "附近地点"}</small>
      <div className="options" key={q}>
        <p role="status">
          {q
            ? notice ||
              (!csrf && !local.length && cities ? "没有找到城市。" : "")
            : message}
        </p>
        {(q ? results : nearby).map((p, i) => choice(p, i))}
        {!q && here && choice(here, -1)}
        {local.map((p, i) => choice(p, i, true))}
        {error && <button onClick={() => refetch()}>重新加载城市</button>}
      </div>
      <small>
        {csrf
          ? "地点数据 © 高德地图 · 定位与搜索会向高德发送坐标或关键词"
          : "离线城市 · 选择后发布才会保存地点"}
      </small>
    </dialog>
  );
}
function convert(p: Place, g: typeof import("gcoord").default): Place {
  const [longitude, latitude] = g.transform(
    [p.longitude, p.latitude],
    g.GCJ02,
    g.WGS84,
  );
  return {
    longitude,
    latitude,
    name: Array.from(p.name).slice(0, 80).join(""),
  };
}
export function Footprints({
  write,
  selected,
  records,
  select,
}: {
  selected?: Point[];
  records: React.ReactNode;
  write: (point: Place) => void;
  select: (p?: Point[]) => void;
}) {
  const { data, error, refetch } = useQuery({
    queryKey: ["places"],
    queryFn: () => request<Point[]>("places"),
  });
  const [picking, mode] = useState(false);
  const [candidate, mark] = useState<Place>();
  const [name, rename] = useState("");
  function cancel() {
    mode(false);
    mark(undefined);
    rename("");
  }
  useEffect(() => {
    if (!selected || !data) return;
    const current = new Map(data.map((p) => [p.anchor, p.count]));
    if (selected.some((p) => current.get(p.anchor) !== p.count)) select();
  }, [data, selected, select]);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) sheet.current?.focus({ preventScroll: true });
  }, [selected]);
  if (error) return <button onClick={() => refetch()}>重新读取足迹</button>;
  if (!data) return <p className="empty">正在读取足迹…</p>;
  const count = selected?.reduce((n, p) => n + p.count, 0);
  return (
    <section
      aria-label="足迹"
      className="footprints"
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !document.querySelector(".yarl__root, .actions details[open]")
        ) {
          select();
          cancel();
        }
      }}
    >
      <div className="mapFrame">
        <Suspense fallback={<p>正在展开地图…</p>}>
          <MapView
            points={data}
            select={select}
            selected={selected}
            mark={picking ? mark : undefined}
            candidate={candidate}
          />
        </Suspense>
        <button
          className="pinAction"
          onClick={() => {
            if (picking) cancel();
            else {
              select();
              mode(true);
            }
          }}
        >
          {picking ? "取消选点" : "地图选点"}
        </button>
        {(!data.length || picking) && !candidate && (
          <p className="mapHint">
            {picking
              ? "轻触地图选择地点"
              : "发记录时选一个地点，就能在这里回看。"}
          </p>
        )}
      </div>
      {picking && candidate && (
        <div className="row writeAt">
          <input
            aria-label="选点名称"
            placeholder="给这里起个名字"
            maxLength={80}
            value={name}
            onChange={(e) => rename(e.target.value)}
          />
          <button
            onClick={() => write({ ...candidate, name: name.trim() || "此处" })}
          >
            在这里记录
          </button>
        </div>
      )}
      {selected && (
        <section
          key={selected.map((p) => p.anchor).join(",")}
          className="pinSheet"
          aria-label="足迹动态"
        >
          <div className="row">
            <h2>
              {selected.length === 1 ? selected[0].name : "附近的动态"} ·{" "}
              {count} 条
            </h2>
            {selected.length === 1 && (
              <button onClick={() => write(selected[0])}>在这里记录</button>
            )}
            <button aria-label="关闭足迹动态" onClick={() => select()}>
              <X size={18} />
            </button>
          </div>
          <div className="pinEntries" ref={sheet} tabIndex={0}>
            {records}
          </div>
        </section>
      )}
    </section>
  );
}
