import { inlineError, ask, Confirmation } from "./confirm";
import { Settings } from "./settings";
import { KeyLogin } from "./security";
import { Footprints, type Point } from "./place";
import { Content, Reference } from "./content";
import type { Place } from "./api";
import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { CircleDot, Search, X } from "lucide-react";
import { Compose } from "./compose";
import {
  captureReadingPosition,
  SearchForm,
  Bookmark,
  type Filters,
} from "./review";
import { Album, type Picture } from "./album";
import { Actions } from "./actions";

import { message, request, type Page, type Session } from "./api";
import {
  Calendar,
  Masthead,
  DayHeading,
  monthLabel,
  Memories,
  useClock,
  type Summary,
} from "./calendar";
import type { Entry } from "./api";
import "./style.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
// All readers depend on the same committed records.
async function refreshJournal() {
  await Promise.all(
    ["feed", "calendar", "album", "places", "storage"].map((key) => {
      const queryKey = [key];
      client.removeQueries({ queryKey, type: "inactive" });
      return client.invalidateQueries({ queryKey });
    }),
  );
}
const brand = (
  <strong>
    <CircleDot size={25} strokeWidth={2.5} />
    片刻
  </strong>
);
function SignIn({
  ready,
  refresh,
  passkeys,
}: {
  passkeys: boolean;
  ready: boolean;
  refresh: () => void;
}) {
  const [error, warn] = useState(""),
    [busy, set] = useState(false);
  return (
    <main className="login">
      {brand}
      <h1>{ready ? "欢迎回来" : "给自己留一份当时的记录。"}</h1>
      <form
        onInvalid={inlineError(warn)}
        onSubmit={async (e) => {
          e.preventDefault();
          set(true);
          warn("");
          const data = Object.fromEntries(new FormData(e.currentTarget));
          try {
            await request(ready ? "login" : "setup", "", data);
            refresh();
          } catch (e) {
            warn(message(e));
          } finally {
            set(false);
          }
        }}
      >
        <label>
          账号
          <input name="name" autoComplete="username" required maxLength={40} />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            minLength={10}
            required
            autoComplete={ready ? "current-password" : "new-password"}
            placeholder={ready ? "" : "至少 10 个字符"}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="primary">
          {ready ? "登录" : "创建个人账号"}
        </button>
      </form>
      {ready && passkeys && <KeyLogin refresh={refresh} />}
    </main>
  );
}
function Timeline({
  csrf,
  query,
  entryUid,
  archived,
  anchors,
  date,
  zone,
  quote,
  onManaged,
}: {
  csrf: string;
  query: Filters;
  entryUid?: string;
  archived: boolean;
  anchors?: string[];
  date: string;
  zone: string;
  onManaged: (uid: string) => Promise<void>;
  quote: (e: Entry) => void;
}) {
  const filtered = Object.values(query).some(Boolean);
  const feed = useInfiniteQuery({
    queryKey: ["feed", archived, query, date, zone, anchors, entryUid],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      filtered || archived || date || anchors || entryUid
        ? request<Page>("search", csrf, {
            ...query,
            entryUid,
            archived,
            date,
            anchors,
            zone,
            before: pageParam,
          })
        : request<Page>("entries?before=" + pageParam),
    getNextPageParam: (p) => p.next || undefined,
  });
  const entries = feed.data?.pages.flatMap((p) => p.entries) ?? [];
  let day = "",
    month = "";
  return (
    <section aria-label={archived ? "归档" : "动态"}>
      {feed.isPending ? (
        <p className="empty">正在读取…</p>
      ) : !entries.length && !feed.error ? (
        <p className="empty">
          {entryUid
            ? "原动态已移除或状态已变化。"
            : filtered
              ? "没有找到相关记录"
              : archived
                ? "还没有归档的记录。"
                : date
                  ? "这一天没有记录。"
                  : "从今天的第一条记录开始。"}
        </p>
      ) : null}
      {entries.map((entry) => {
        const d = new Date(entry.created * 1000);
        const date = d.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "short",
        });
        const first = date !== day;
        day = date;
        const heading = monthLabel(d);
        const newMonth = month !== heading;
        month = heading;
        return (
          <div
            key={entry.uid}
            className="dated"
            data-month={heading}
            data-record={entry.uid}
          >
            {first && <DayHeading d={d} date={date} newMonth={newMonth} />}
            <article>
              <div className="row stamp">
                <time dateTime={d.toISOString()} title={d.toLocaleString()}>
                  {d.toLocaleTimeString("zh-CN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                  })}
                </time>
                <Actions
                  onManaged={onManaged}
                  quote={quote}
                  entry={entry}
                  csrf={csrf}
                  archived={archived}
                />
              </div>
              <Content entry={entry} />
              {entry.referenced && <Reference entry={entry.original} />}
            </article>
          </div>
        );
      })}
      {feed.error ? (
        <button onClick={() => feed.refetch()}>读取失败，重新加载</button>
      ) : (
        feed.hasNextPage && (
          <button
            disabled={feed.isFetching}
            onClick={() => feed.fetchNextPage()}
          >
            更早的记录
          </button>
        )
      )}
    </section>
  );
}
function ArchiveRecords({
  csrf,
  zone,
  back,
}: {
  csrf: string;
  zone: string;
  back: React.ReactNode;
}) {
  const [query, find] = useState<Filters>({});
  const [search, show] = useState(false);
  return (
    <>
      <div className="archiveTitle">
        {back}
        <h2>归档</h2>
        <button
          aria-label={search ? "关闭搜索" : "搜索归档"}
          onClick={() => {
            show(!search);
            find({});
          }}
        >
          {search ? <X size={17} /> : <Search size={17} />}
        </button>
      </div>
      <div className="archiveScroll">
        {search && <SearchForm day="" apply={find} />}
        <Timeline
          csrf={csrf}
          zone={zone}
          archived
          date=""
          query={query}
          onManaged={refreshJournal}
          quote={() => {}}
        />
      </div>
    </>
  );
}

function Home({ session, exit }: { session: Session; exit: () => void }) {
  const { csrf } = session;
  const { today, zone } = useClock();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    let last = window.scrollY;
    function scroll() {
      const y = Math.max(0, window.scrollY);
      if (document.body.classList.contains("settings-open")) return;
      if (y > 110 && Math.abs(y - last) < 18) return;
      bar.current?.classList.toggle("retreat", y > 110 && y > last);
      last = y;
    }
    window.addEventListener("scroll", scroll, { passive: true });
    return () => window.removeEventListener("scroll", scroll);
  }, []);
  const hashDay = () =>
    /^#day=\d{4}-\d{2}-\d{2}$/.test(location.hash) &&
    Number.isFinite(Date.parse(location.hash.slice(5))) &&
    new Date(location.hash.slice(5))
      .toISOString()
      .startsWith(location.hash.slice(5))
      ? location.hash.slice(5)
      : "";
  const [writingPlace, locate] = useState<Place>();
  const [original, viewOriginal] = useState<Picture>();
  const albumScroll = useRef(0);
  const seen = useRef(session.revision);
  useEffect(() => {
    if (session.revision === seen.current) return;
    seen.current = session.revision;
    const restore = captureReadingPosition();
    void refreshJournal().then(() => {
      if (restore) requestAnimationFrame(restore);
    });
  }, [session.revision]);
  const [point, pick] = useState<Point[]>();
  const [view, select] = useState(hashDay() ? "日历" : "动态");
  const [chosen, choose] = useState(hashDay);
  const day = chosen || today;
  const [source, setSource] = useState<Entry>();
  const month = (view === "日历" ? day : today).slice(0, 7);
  const calendar = useQuery({
    queryKey: ["calendar", month, today, zone],
    queryFn: () => request<Summary>("calendar", csrf, { month, today, zone }),
  });
  function navigate(label: string, d = "") {
    select(label);
    viewOriginal(undefined);
    pick(undefined);
    choose(d);
    toggle(false);
    find({});
    history.replaceState(
      null,
      "",
      label === "日历" ? "#day=" + (d || today) : "/",
    );
    window.scrollTo(0, 0);
  }
  function open(d: string) {
    navigate("日历", d);
  }
  function quote(entry: Entry) {
    setSource(entry);
    navigate("动态");
    requestAnimationFrame(() => document.querySelector("textarea")?.focus());
  }

  const [search, toggle] = useState(false),
    [query, find] = useState<Filters>({}),
    [settings, configure] = useState(false);
  const feed = (
    <Timeline
      entryUid={original?.entryUid}
      anchors={point?.map((p) => p.anchor)}
      onManaged={(uid) => {
        pick(undefined);
        setSource((old) => (old?.uid === uid ? undefined : old));
        return refreshJournal();
      }}
      quote={quote}
      zone={zone}
      date={view === "日历" && !query.from && !query.until ? day : ""}
      csrf={csrf}
      query={query}
      archived={original?.archived ?? false}
    />
  );
  return (
    <>
      <Confirmation />
      <header ref={bar}>
        <div className="row">
          {brand}
          <nav aria-label="回看">
            {["动态", "日历", "相册", "足迹"].map((label) => (
              <button
                className="tab"
                key={label}
                aria-current={view === label ? "page" : undefined}
                onClick={() => {
                  navigate(label);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          <nav>
            <button
              aria-label={search ? "关闭搜索" : "搜索"}
              onClick={() => {
                if (view === "相册" || view === "足迹") navigate("动态");
                toggle(!search);
                find({});
              }}
            >
              {search ? <X /> : <Search />}
            </button>
            <Settings
              exit={exit}
              session={session}
              open={settings}
              toggle={configure}
              archive={(back) => (
                <ArchiveRecords csrf={csrf} zone={zone} back={back} />
              )}
            />
          </nav>
        </div>
      </header>
      <main
        className={
          view === "足迹"
            ? "atlas"
            : view === "动态" && !search
              ? "home"
              : undefined
        }
      >
        {search && <SearchForm apply={find} day={view === "日历" ? day : ""} />}
        {view !== "足迹" && <Bookmark scope={view} />}
        <div hidden={search || view !== "动态"}>
          <Masthead today={today} />
          <Compose
            place={writingPlace}
            locate={locate}
            active={view === "动态" && !search && !settings}
            source={source}
            cancel={() => setSource(undefined)}
            csrf={csrf}
            onPosted={() => {
              setSource(undefined);
              void refreshJournal();
            }}
          />
        </div>
        {view === "动态" && !search && calendar.data && (
          <Memories items={calendar.data.memories} open={open} />
        )}
        {view === "日历" &&
          !query.from &&
          !query.until &&
          (calendar.data ? (
            <Calendar
              day={day}
              today={today}
              open={open}
              data={calendar.data}
            />
          ) : calendar.error ? (
            <button onClick={() => calendar.refetch()}>
              日历读取失败，重新加载
            </button>
          ) : (
            <p className="empty">正在读取日历…</p>
          ))}
        {view === "足迹" && (
          <Footprints
            records={feed}
            selected={point}
            select={pick}
            write={async (p) => {
              if (
                writingPlace &&
                !(await ask(
                  "替换地点？",
                  "正在写的记录将改用「" + p.name + "」。",
                  "替换地点",
                ))
              )
                return;
              locate(p);
              navigate("动态");
              requestAnimationFrame(() =>
                document.querySelector("textarea")?.focus(),
              );
            }}
          />
        )}
        {view === "相册" && (
          <div hidden={!!original}>
            <Album
              csrf={csrf}
              zone={zone}
              open={(p) => {
                albumScroll.current = scrollY;
                viewOriginal(p);
                window.scrollTo(0, 0);
              }}
            />
          </div>
        )}
        {original?.archived && <small>原动态已归档</small>}
        {original && (
          <button
            onClick={() => {
              viewOriginal(undefined);
              requestAnimationFrame(() =>
                window.scrollTo(0, albumScroll.current),
              );
            }}
          >
            返回相册
          </button>
        )}
        {(view !== "相册" || original) && view !== "足迹" && feed}
        {view !== "足迹" && <footer>片刻 · v1.0.0-rc.2</footer>}
      </main>
    </>
  );
}
function App() {
  const session = useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      const next = await request<Session>("session");
      if (typeof next?.csrf !== "string" || typeof next.ready !== "boolean")
        throw new Error("暂时无法确认登录状态。");
      const old = client.getQueryData<Session>(["session"]);
      if (old?.csrf && old.csrf !== next.csrf)
        window.dispatchEvent(new Event("signed-out"));
      return next;
    },
    refetchInterval: (q) => (q.state.data?.csrf ? 5000 : false),
    refetchOnWindowFocus: true,
  });
  function exit() {
    client.clear();
    location.replace("/");
  }
  useEffect(() => {
    const channel = new BroadcastChannel("pianke");
    channel.onmessage = exit;
    window.addEventListener("signed-out", exit);
    return () => {
      channel.close();
      window.removeEventListener("signed-out", exit);
    };
  }, []);
  if (!session.data)
    return (
      <main>
        {session.error ? (
          <button onClick={() => session.refetch()}>连接失败，重新连接</button>
        ) : (
          "片刻"
        )}
      </main>
    );
  return session.data.csrf ? (
    <Home session={session.data} exit={exit} />
  ) : (
    <SignIn
      ready={session.data.ready}
      passkeys={session.data.passkeys}
      refresh={() => {
        client.removeQueries({ queryKey: ["feed"] });
        void session.refetch();
      }}
    />
  );
}
// Safari may apply :focus-visible when a dialog returns focus after a tap.
document.addEventListener(
  "pointerdown",
  (event) => {
    document.documentElement.dataset.pointer = event.pointerType;
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    if (!event.metaKey && !event.altKey && !event.ctrlKey)
      delete document.documentElement.dataset.pointer;
  },
  true,
);

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
