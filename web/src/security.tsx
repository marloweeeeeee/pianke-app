import { inlineError, ask } from "./confirm";
import { useState } from "react";
import { LockKeyhole, KeyRound } from "lucide-react";
import { message, request, date, type Session } from "./api";
import type { Account } from "./settings";
const canUseKeys =
  typeof window.PublicKeyCredential !== "undefined" &&
  typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function" &&
  typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function" &&
  typeof PublicKeyCredential.prototype.toJSON === "function";
export const failure = (e: unknown) =>
  e instanceof DOMException
    ? "通行密钥操作未完成，可重试或使用密码。"
    : message(e);

export function KeyLogin({ refresh }: { refresh: () => void }) {
  const [error, warn] = useState("");
  const [busy, set] = useState(false);
  if (!canUseKeys) return null;
  return (
    <>
      <button
        disabled={busy}
        onClick={async () => {
          set(true);
          warn("");
          try {
            const { publicKey } = await request<{
              publicKey: PublicKeyCredentialRequestOptionsJSON;
            }>("passkey/login/begin", "", {});
            const result = await navigator.credentials.get({
              publicKey:
                PublicKeyCredential.parseRequestOptionsFromJSON(publicKey),
            });
            if (!(result instanceof PublicKeyCredential))
              throw new Error("未取得通行密钥");
            await request("passkey/login/finish", "", result.toJSON());
            refresh();
          } catch (e) {
            warn(failure(e));
          } finally {
            set(false);
          }
        }}
      >
        <KeyRound size={18} />
        使用通行密钥
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Security({
  session,
  keys,
  refresh,
  run,
  signOut,
  warn,
}: {
  session: Session;
  keys: Account["keys"];
  refresh: () => Promise<void>;
  run: (fn: () => Promise<void>, ok?: string) => Promise<void>;
  signOut: () => void;
  warn: (s: string) => void;
}) {
  const { csrf } = session;
  const [password, confirmPassword] = useState("");
  return (
    <>
      <details name="security">
        <summary>
          <LockKeyhole size={17} />
          修改密码
        </summary>
        <form
          onInvalid={inlineError(warn)}
          onSubmit={async (e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            if (fields.get("next") !== fields.get("repeat")) {
              warn("两次新密码不一致。");
              return;
            }
            if (
              !(await ask(
                "修改密码？",
                "所有设备都会退出登录，未发布的内容会清空。",
                "确认修改",
              ))
            )
              return;
            void run(async () => {
              await request("password", csrf, {
                current: fields.get("current"),
                next: fields.get("next"),
              });
              signOut();
            });
          }}
        >
          <label>
            当前密码
            <input
              required
              name="current"
              type="password"
              autoComplete="current-password"
            />
          </label>
          <label>
            新密码
            <input
              required
              minLength={10}
              placeholder="至少 10 个字符"
              name="next"
              type="password"
              autoComplete="new-password"
            />
          </label>
          <label>
            确认新密码
            <input
              required
              minLength={10}
              name="repeat"
              type="password"
              autoComplete="new-password"
            />
          </label>
          <button className="primary">修改密码</button>
        </form>
      </details>
      {session.passkeys && (
        <details name="security">
          <summary>
            <KeyRound size={17} />
            通行密钥
          </summary>
          <section>
            <p>
              改密码会退出所有设备，已登记的通行密钥仍可登录。移除密钥后，可在设备页退出其他会话。
            </p>
            <label>
              验证当前密码
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => confirmPassword(e.target.value)}
              />
            </label>
            {keys.map((key) => (
              <div key={key.id} className="row">
                <div>
                  {key.label}
                  <small>{date(key.created)}</small>
                </div>
                <button
                  disabled={!password}
                  onClick={async () => {
                    if (
                      await ask(
                        "移除通行密钥？",
                        "移除后将无法再用「" + key.label + "」登录。",
                        "确认移除",
                        true,
                      )
                    )
                      void run(async () => {
                        await request("passkey/remove", csrf, {
                          id: key.id,
                          password,
                        });
                        confirmPassword("");
                        await refresh();
                      }, "已移除通行密钥");
                  }}
                >
                  移除
                </button>
              </div>
            ))}
            {canUseKeys ? (
              <form
                onInvalid={inlineError(warn)}
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const label = new FormData(form).get("label");
                  void run(async () => {
                    const { publicKey } = await request<{
                      publicKey: PublicKeyCredentialCreationOptionsJSON;
                    }>("passkey/add/begin", csrf, { label, password });
                    confirmPassword("");
                    const result = await navigator.credentials.create({
                      publicKey:
                        PublicKeyCredential.parseCreationOptionsFromJSON(
                          publicKey,
                        ),
                    });
                    if (!(result instanceof PublicKeyCredential))
                      throw new Error("未完成登记");
                    await request("passkey/add/finish", csrf, result.toJSON());
                    form.reset();
                    await refresh();
                  }, "已添加通行密钥");
                }}
              >
                <label>
                  密钥名称
                  <input
                    name="label"
                    maxLength={40}
                    required
                    placeholder="例如，我的手机"
                  />
                </label>
                <button disabled={!password}>
                  <KeyRound size={16} />
                  添加通行密钥
                </button>
              </form>
            ) : (
              <small>当前浏览器不支持登记通行密钥。</small>
            )}
          </section>
        </details>
      )}
    </>
  );
}
