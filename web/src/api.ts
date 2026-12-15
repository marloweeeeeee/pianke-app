export type Session = {
  maps?: { amap: boolean; tiandituKey?: string };
  ready: boolean;
  revision?: string;
  passkeys: boolean;
  build: string;
  source?: boolean;
  csrf: string;
};
export type Place = { name: string; latitude: number; longitude: number };
export type Entry = {
  place?: Place;
  videos?: string[];
  audio?: string;
  duration?: number;
  uid: string;
  body: string;
  created: number;
  photos: string[];
  referenced: boolean;
  original?: Entry;
};
export type Page = { entries: Entry[]; next: string };
export const photoURL = (id: string) => "/api/photos/" + id;
export class StagedPhotoExpired extends Error {}
export async function request<T>(
  path: string,
  csrf = "",
  data?: FormData | object,
): Promise<T> {
  const headers = new Headers();
  if (csrf) headers.set("X-CSRF", csrf);
  if (data && !(data instanceof FormData))
    headers.set("Content-Type", "application/json");
  const r = await fetch("/api/" + path, {
    method: data ? "POST" : "GET",
    headers,
    body: data instanceof FormData ? data : JSON.stringify(data),
  });
  if (path === "entries" && data && (r.status >= 500 || r.redirected))
    throw new Error("未收到发布确认，请先核对动态。");
  if (!r.ok) {
    if (
      path === "entries" &&
      r.status === 410 &&
      r.headers.get("X-Pianke-Stage") === "expired"
    )
      throw new StagedPhotoExpired();
    if (csrf && r.status === 401) window.dispatchEvent(new Event("signed-out"));
    if (path === "entries" && r.status === 400) {
      const detail = await r.json().catch(() => null);
      if (Number.isInteger(detail?.photo)) {
        const reason: Record<string, string> = {
          name: "文件名无法读取",
          bytes: "超过单张 12 MB 限制",
          pixels: "分辨率过高，未能自动缩小",
          format: "无法识别图片编码",
          decode: "图片数据不完整或无法解码",
        };
        throw new Error(
          "第 " +
            detail.photo +
            " 张照片" +
            (reason[detail.reason] || "无法读取") +
            "，请移除或换一张。",
        );
      }
      throw new Error("未能发布，请检查正文、地点或录音。");
    }
    throw new Error(
      (
        {
          400: "请检查填写的内容。",
          401: path.startsWith("passkey/")
            ? "该通行密钥不可用，请使用密码。"
            : "账号或密码不正确。",
          403: "请刷新后重新登录。",
          409: "内容已变化，请重新核对。",
          413: "上传内容超过服务器限制，请减少附件或分开发。",
          422: "当前密码不正确。",
          429: "请稍后再试。",
        } as Record<number, string>
      )[r.status] ?? "暂时无法完成，请稍后再试。",
    );
  }
  if (!r.headers.get("content-type")?.includes("application/json"))
    return undefined as T;
  try {
    return await r.json();
  } catch (error) {
    if (path === "entries" && data)
      throw new Error("未收到发布确认，请先核对动态。");
    throw error;
  }
}
export const message = (e: unknown) =>
  e instanceof TypeError
    ? "连接中断，请核对动态。"
    : e instanceof Error
      ? e.message
      : "操作未完成。";

export const date = (s: number) =>
  new Date(s * 1000).toLocaleString("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
