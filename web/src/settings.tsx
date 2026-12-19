import { ask } from "./confirm";
import { useModal } from "./modal";
import { useEffect, useState, useRef, useLayoutEffect } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  Settings2,
  ShieldCheck,
  MonitorSmartphone,
  Database,
  Info,
  X,
  LogOut,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Security, failure } from "./security";
import { date, request, type Session } from "./api";

export type Account = {
  theme: string;
  name: string;
  devices: {
    device: string;
    created: number;
    seen: number;
    current: boolean;
  }[];
  keys: { id: number; label: string; created: number }[];
};
export function Settings({
  session,
  exit,
  open,
  toggle,
  archive,
}: {
  session: Session;
  exit: () => void;
  open: boolean;
  archive: (back: React.ReactNode) => React.ReactNode;
  toggle: (v: boolean) => void;
}) {
  const { csrf } = session;
  const account = useQuery({
    queryKey: ["account", csrf],
    queryFn: () => request<Account>("account", csrf),
    refetchOnWindowFocus: true,
  });
  const data = account.data;
  useEffect(() => {
    document.documentElement.dataset.theme = data?.theme ?? "system";
    return () => {
      delete document.documentElement.dataset.theme;
    };
  }, [data?.theme]);
  const dialog = useModal(open);
  function signOut() {
    const channel = new BroadcastChannel("pianke");
    channel.postMessage("logout");
    channel.close();
    exit();
  }
  return (
    <>
      <button
        aria-label="个人设置"
        onClick={() => {
          toggle(true);
          void account.refetch();
        }}
      >
        <Settings2 />
      </button>
      <dialog
        className="settings"
        aria-label="个人设置"
        ref={dialog}
        onCancel={(e) => {
          if (e.currentTarget.querySelector(".journalViewer"))
            e.preventDefault();
        }}
        onClose={(e) => {
          if (e.target === e.currentTarget) toggle(false);
        }}
      >
        {open && (
          <>
            <div className="row">
              <h1>个人设置</h1>
              {data && <ThemeButton theme={data.theme} csrf={csrf} />}
              <button aria-label="关闭设置" onClick={() => toggle(false)}>
                <X />
              </button>
            </div>
            {data ? (
              <Panel
                archive={archive}
                data={data}
                session={session}
                refresh={async () => {
                  await account.refetch();
                }}
                signOut={signOut}
              />
            ) : account.error ? (
              <button onClick={() => account.refetch()}>重新加载</button>
            ) : (
              <p>正在读取…</p>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
function ThemeButton({ theme, csrf }: { theme: string; csrf: string }) {
  const cache = useQueryClient();
  const [busy, lock] = useState(false);
  const [error, warn] = useState(false);
  const [systemDark, setDark] = useState(
    () => matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const dark = theme === "dark" || (theme === "system" && systemDark);
  const label = dark ? "切换到浅色" : "切换到深色";
  return (
    <>
      {error && <small role="alert">切换失败</small>}
      <button
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={async () => {
          const next = dark ? "light" : "dark";
          lock(true);
          warn(false);
          try {
            await request("theme", csrf, { theme: next });
            await cache.cancelQueries({ queryKey: ["account", csrf] });
            cache.setQueryData<Account>(
              ["account", csrf],
              (old) => old && { ...old, theme: next },
            );
          } catch {
            warn(true);
          } finally {
            lock(false);
          }
        }}
      >
        {dark ? <Sun size={19} /> : <Moon size={19} />}
      </button>
    </>
  );
}
function Panel({
  archive,
  data,
  session,
  refresh,
  signOut,
}: {
  archive: (back: React.ReactNode) => React.ReactNode;
  data: Account;
  session: Session;
  refresh: () => Promise<void>;
  signOut: () => void;
}) {
  const { csrf } = session;
  const [reading, read] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const offset = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (reading) back.current?.focus({ preventScroll: true });
    else if (offset.current !== undefined) {
      const panel = entry.current?.closest(".settingsContent");
      if (panel) panel.scrollTop = offset.current;
      entry.current?.focus({ preventScroll: true });
      offset.current = undefined;
    }
  }, [reading]);
  const [page, tab] = useState("安全");
  const [notice, say] = useState(""),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  async function run(fn: () => Promise<void>, ok = "") {
    if (busy) return;
    lock(true);
    warn("");
    say("");
    try {
      await fn();
      say(ok);
    } catch (e) {
      warn(failure(e));
    } finally {
      lock(false);
    }
  }

  return (
    <>
      {reading && (
        <div className="archiveReader">
          {archive(
            <button ref={back} onClick={() => read(false)}>
              <ChevronLeft size={17} />
              返回数据
            </button>,
          )}
        </div>
      )}
      <div className="preferences" hidden={reading}>
        <div>
          <nav aria-label="设置分类">
            {Object.entries({
              安全: ShieldCheck,
              设备: MonitorSmartphone,
              数据: Database,
              关于: Info,
            }).map(([label, Icon]) => (
              <button
                key={label}
                className="tab"
                disabled={busy}
                aria-current={label === page ? "page" : undefined}
                onClick={() => {
                  say("");
                  warn("");

                  tab(label);
                }}
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
          </nav>
        </div>
        <div className="settingsBody">
          <div className="settingsContent" key={page}>
            <fieldset disabled={busy}>
              <h2>{page}</h2>
              {page === "安全" && (
                <Security
                  session={session}
                  keys={data.keys}
                  refresh={refresh}
                  run={run}
                  signOut={signOut}
                  warn={warn}
                />
              )}
              {page === "设备" && (
                <>
                  <p>
                    每次登录对应一个会话。设备类型由浏览器提供，活动时间最多延迟五分钟。
                  </p>
                  {data.devices.map((d, i) => (
                    <div key={i} className="device">
                      {d.device}
                      {d.current ? " · 当前会话" : ""}
                      <small>登录于 {date(d.created)}</small>
                      <small>最近活动 {date(d.seen)}</small>
                    </div>
                  ))}
                  <button
                    disabled={data.devices.length < 2}
                    onClick={async () => {
                      if (
                        await ask(
                          "退出其他设备？",
                          "当前登录会保留，其他设备需要重新登录。",
                          "确认退出",
                        )
                      )
                        void run(async () => {
                          await request("revoke", csrf, {});
                          await refresh();
                        }, "其他会话已退出");
                    }}
                  >
                    退出其他设备
                  </button>
                </>
              )}
              {page === "数据" && (
                <>
                  <DataPanel csrf={csrf} />
                  <button
                    className="archiveEntry"
                    ref={entry}
                    onClick={(e) => {
                      offset.current =
                        e.currentTarget.closest(".settingsContent")
                          ?.scrollTop ?? 0;
                      read(true);
                    }}
                  >
                    归档
                    <ChevronRight size={16} />
                  </button>
                </>
              )}
              {page === "关于" && (
                <section>
                  <h3>片刻 Pianke</h3>
                  <p>
                    一个人的私密时间记录。写下此刻，日后按时间、照片、地点或一句话找回它。
                  </p>
                  <small>
                    {session.build.includes("-rc.") && "发布候选版 · "}
                    {session.build}
                  </small>
                  {session.source && (
                    <a href="/assets/source.tar.gz" download>
                      下载对应源码 · AGPL-3.0
                    </a>
                  )}
                  <a
                    href="https://github.com/marloweeeeeee/pianke-app"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    GitHub 项目仓库 ↗
                  </a>
                </section>
              )}
            </fieldset>
            {notice && <p role="status">{notice}</p>}
            {error && <p role="alert">{error}</p>}
          </div>
          <button
            className="leave"
            disabled={busy}
            onClick={async () => {
              if (await ask("退出登录？", "未发布的内容会清空。", "确认退出"))
                void run(async () => {
                  await request("logout", csrf, {});
                  signOut();
                });
            }}
          >
            <LogOut size={16} />
            退出登录
          </button>
        </div>
      </div>
    </>
  );
}

type Usage = {
  exportFiles: number;
  exportFileLimit: number;
  exportMedia: number;
  exportMediaLimit: number;
  entries: number;
  photos: number;
  audio: number;
  database: number;
  updated: number;
};
function size(bytes: number) {
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(1) + " GiB";
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / 1048576).toFixed(2) + " MiB";
}
function DataPanel({ csrf }: { csrf: string }) {
  const usage = useQuery({
    queryKey: ["storage", csrf],
    queryFn: () => request<Usage>("storage", csrf),
  });
  const d = usage.data;
  const capacity = d
    ? Math.max(
        d.exportFiles / d.exportFileLimit,
        d.exportMedia / d.exportMediaLimit,
      )
    : 0;
  return (
    <section>
      <div className="row">
        <h3>存储空间</h3>
        <button
          disabled={usage.isFetching}
          onClick={() => void usage.refetch()}
        >
          刷新
        </button>
      </div>
      {usage.isError && <p role="alert">读取失败，请刷新。</p>}
      {d && (
        <>
          <div className="row">
            全部记录（含归档）<span>{d.entries} 条</span>
          </div>
          <div className="row">
            照片<span>{size(d.photos)}</span>
          </div>
          <div className="row">
            录音<span>{size(d.audio)}</span>
          </div>
          <div className="row">
            数据库 · SQLite<span>{size(d.database)}</span>
          </div>
          <div className="row">
            合计<span>{size(d.audio + d.photos + d.database)}</span>
          </div>
          <small>不含缓存和临时文件 · {date(d.updated)} 更新</small>
        </>
      )}
      <form
        action="/api/export"
        method="post"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          if (
            (await ask(
              "导出片刻？",
              "文件包含全部私人记录、地点和媒体，未经加密。请在可信设备上保存。",
              "确认下载",
            )) &&
            form.isConnected
          )
            form.submit();
        }}
      >
        <input type="hidden" name="csrf" value={csrf} />
        {d && capacity >= 0.8 && (
          <p role="alert">
            {capacity > 1
              ? "已超过单份 ZIP 的容量限制"
              : "即将达到单份 ZIP 的容量限制"}
            。
            {d.exportFiles / d.exportFileLimit >= 0.8 &&
              `文件数 ${d.exportFiles.toLocaleString("zh-CN")} / ${d.exportFileLimit.toLocaleString("zh-CN")}。`}
            {d.exportMedia / d.exportMediaLimit >= 0.8 &&
              `媒体用量（含预留）${size(d.exportMedia)} / ${size(d.exportMediaLimit)}。`}
            请先做整库快照，保留所有原件。
          </p>
        )}
        <button className="primary" disabled={capacity > 1}>
          导出片刻
        </button>
        <small>
          解压后打开「打开片刻.html」即可离线阅读。请加密保管原始 ZIP。
        </small>
      </form>
      <details>
        <summary>导入片刻</summary>
        <p>
          仅支持在服务器本机导入到全新目录。请交由实例维护者使用安装包中的导入工具，先校验再恢复。不会合并或覆盖当前记录。
        </p>
      </details>
    </section>
  );
}
