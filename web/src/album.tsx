import { DayHeading, monthLabel } from "./calendar";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { photoURL, request } from "./api";
import { MonthPicker } from "./month";
import { Photos } from "./photos";

export type Picture = {
  uid: string;
  created: number;
  entryUid: string;
  archived: boolean;
};
type AlbumPage = { items: Picture[]; next: string };
export function Album({
  open,
  zone,
  csrf,
}: {
  open: (p: Picture) => void;
  zone: string;
  csrf: string;
}) {
  const [month, choose] = useState("");
  const album = useInfiniteQuery({
    queryKey: ["album", month, zone],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      month
        ? request<AlbumPage>("album", csrf, { before: pageParam, month, zone })
        : request<AlbumPage>("album?before=" + pageParam),
    getNextPageParam: (p) => p.next || undefined,
  });
  const groups = new Map<string, Picture[]>();
  for (const page of album.data?.pages ?? []) {
    for (const item of page.items) {
      const day = new Date(item.created * 1000).toLocaleDateString("zh-CN", {
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "short",
      });
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day)!.push(item);
    }
  }
  let previous = "";
  return (
    <section className="album" aria-label="相册">
      <div className="row month">
        <MonthPicker label="相册月份" value={month} choose={choose} />
        {month && <button onClick={() => choose("")}>全部照片</button>}
      </div>
      {album.isPending ? (
        <p className="empty">正在读取…</p>
      ) : !groups.size && !album.error ? (
        <p className="empty">
          {month ? "这个月没有照片。" : "发布的照片会按日期收在这里。"}
        </p>
      ) : null}
      {Array.from(groups, ([day, items]) => {
        const d = new Date(items[0].created * 1000);
        const label = monthLabel(d);
        const newMonth = label !== previous;
        previous = label;
        return (
          <div key={day} className="dated" data-month={label}>
            <DayHeading d={d} date={day} newMonth={newMonth} />
            <Photos
              urls={items.map((item) => photoURL(item.uid))}
              album
              openOriginal={(i) => open(items[i])}
            />
          </div>
        );
      })}
      {album.error ? (
        <button onClick={() => album.refetch()}>读取失败，重新加载</button>
      ) : (
        album.hasNextPage && (
          <button
            disabled={album.isFetching}
            onClick={() => album.fetchNextPage()}
          >
            更早的照片
          </button>
        )
      )}
    </section>
  );
}
