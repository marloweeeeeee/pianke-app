import { useCities } from "./cities";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Point } from "./place";
import type { Place } from "./api";

const coords = (p: Place): L.LatLngTuple => [p.latitude, p.longitude];
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "./api";
export default function MapView({
  mark,
  candidate,
  points,
  selected,
  select,
}: {
  mark?: (p: Place) => void;
  candidate?: Place;
  points: Point[];
  selected?: Point[];
  select: (p: Point[]) => void;
}) {
  const tileKey = useQueryClient().getQueryData<Session>(["session"])?.maps
    ?.tiandituKey;
  const [requested, switchMap] = useState(false);
  const online = requested && !!tileKey;
  const { data: cities } = useCities();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    const node = box.current!;
    const m = L.map(node, {
      crs: online ? L.CRS.EPSG3857 : L.CRS.EPSG4326,
      attributionControl: online,
      minZoom: online ? 1 : 0,
      maxZoom: online ? 18 : 16,
      scrollWheelZoom: true,
      maxBounds: [
        [-90, -180],
        [90, 180],
      ],
    }).setView([20, 0], 0);
    map.current = m;
    L.control.scale({ imperial: false }).addTo(m);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(node);
    const controller = new AbortController();
    if (online) {
      for (const layer of ["vec", "cva"]) {
        const url = `https://t0.tianditu.gov.cn/${layer}_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=default&FORMAT=tiles&TILEMATRIXSET=w&LAYER=${layer}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${encodeURIComponent(tileKey)}`;
        L.tileLayer(url, {
          referrerPolicy: "strict-origin",
          attribution: "© 天地图",
          noWrap: true,
          minZoom: 1,
          maxZoom: 18,
        })
          .on("tileerror", () => {
            if (!controller.signal.aborted) fail(true);
          })
          .addTo(m);
      }
    } else
      fetch("/assets/land.json", { signal: controller.signal })
        .then((r) => r.json())
        .then((land) => {
          if (!controller.signal.aborted)
            L.geoJSON(land, {
              interactive: false,
              style: { className: "coast", weight: 1, fillOpacity: 1 },
            }).addTo(m);
        })
        .catch(() => {
          if (!controller.signal.aborted) fail(true);
        });
    return () => {
      observer.disconnect();
      controller.abort();
      m.remove();
      map.current = null;
    };
  }, [attempt, online, tileKey]);
  useEffect(() => {
    if (!mark) return;
    const m = map.current!;
    const choose = (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
        mark({
          name: "此处",
          latitude: +lat.toFixed(6),
          longitude: +lng.toFixed(6),
        });
    };
    m.on("click", choose);
    return () => {
      m.off("click", choose);
    };
  }, [mark, attempt, online]);
  useEffect(() => {
    if (!candidate) return;
    const dot = L.circleMarker(coords(candidate), {
      radius: 9,
      weight: 3,
      color: "#fff",
      fillColor: "#a54329",
      fillOpacity: 1,
      interactive: false,
    }).addTo(map.current!);
    return () => {
      dot.remove();
    };
  }, [candidate, attempt, online]);
  useEffect(() => {
    if (!cities || online) return;
    const m = map.current!;
    const labels = L.layerGroup().addTo(m);
    function drawCities() {
      labels.clearLayers();
      const used: L.Point[] = [];
      const bounds = m.getBounds();
      for (const [rank, name, , lat, lon] of cities!) {
        if (rank > m.getZoom() + 1 || !bounds.contains([lat, lon])) continue;
        const point = m.latLngToContainerPoint([lat, lon]);
        if (
          used.some(
            (p) => Math.abs(p.x - point.x) < 88 && Math.abs(p.y - point.y) < 28,
          )
        )
          continue;
        used.push(point);
        const label = document.createElement("span");
        label.textContent = name;
        const icon = L.divIcon({
          className: "city",
          html: label,
          iconSize: [90, 20],
          iconAnchor: [45, -16],
        });
        L.marker([lat, lon], {
          icon,
          interactive: false,
          keyboard: false,
          zIndexOffset: -1000,
        }).addTo(labels);
        if (used.length >= 40) break;
      }
    }
    drawCities();
    m.on("moveend", drawCities);
    return () => {
      m.off("moveend", drawCities);
      labels.remove();
    };
  }, [cities, attempt, online]);
  useEffect(() => {
    const m = map.current!;
    if (points.length)
      m.fitBounds(points.map(coords), {
        padding: [44, 44],
        maxZoom: online ? 14 : 7,
        animate: false,
      });
  }, [points, attempt, online]);
  useEffect(() => {
    if (mark) return;
    const m = map.current!;
    if (selected) {
      m.invalidateSize({ pan: false });
      m.panTo(coords(selected[0]), { animate: false });
    }
    const layer = L.layerGroup().addTo(m);
    function draw() {
      layer.clearLayers();
      // Adjacent grid cells can straddle the same street. Merge close markers
      // across their shared edge so neither can cover the other's tap target.
      const groups = new Map<string, Point[]>();
      const bounds = m.getBounds().pad(0.2);
      for (const p of points) {
        if (!bounds.contains(coords(p))) continue;
        const xy = m.project(coords(p));
        const x = Math.floor(xy.x / 38),
          y = Math.floor(xy.y / 38);
        const key = x + "," + y;
        let match = groups.get(key);
        for (let dx = -1; !match && dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const neighbor = groups.get(x + dx + "," + (y + dy));
            if (
              neighbor &&
              xy.distanceTo(m.project(coords(neighbor[0]))) < 38
            ) {
              match = neighbor;
              break;
            }
          }
        }
        if (match) match.push(p);
        else groups.set(key, [p]);
      }
      for (const group of groups.values()) {
        const p = group[0];
        const count = group.reduce((n, item) => n + item.count, 0);
        const icon = L.divIcon({
          className:
            selected && group.some((item) => item.anchor === selected[0].anchor)
              ? "pin chosen"
              : "pin",
          html: String(count),
          iconSize: [Math.max(32, 14 + String(count).length * 9), 32],
        });
        const title =
          (group.length === 1 ? p.name : "附近的动态") + " · " + count + " 条";
        const marker = L.marker(coords(p), { icon, title, keyboard: true })
          .on("click", () => select(group))
          .addTo(layer);
        marker.getElement()?.setAttribute("aria-label", title);
      }
    }
    draw();
    m.on("moveend", draw);
    return () => {
      m.off("moveend", draw);
      layer.remove();
    };
  }, [points, selected, select, attempt, mark, online]);
  return (
    <>
      <div className="mapCredit">
        {!online && <small>© Natural Earth</small>}
        {tileKey && (
          <button
            type="button"
            onClick={() => {
              fail(false);
              switchMap(!online);
            }}
          >
            {online ? "切回离线地图" : "使用天地图"}
          </button>
        )}
        {tileKey && !online && (
          <small className="tilePrivacy">
            开启后浏览器直连天地图，对方可见你的 IP 和查看区域。
          </small>
        )}
      </div>
      <div className="map" role="region" aria-label="足迹地图" ref={box} />
      {failed && (
        <button
          className="mapRetry"
          onClick={() => {
            fail(false);
            retry(attempt + 1);
          }}
        >
          重新加载底图
        </button>
      )}
    </>
  );
}
