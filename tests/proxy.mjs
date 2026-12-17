// Run the built binary through a real TLS terminator on loopback only.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const root = await mkdtemp(join(tmpdir(), "pianke-tls-"));
const binary = process.argv[2] || "./bin/pianke";
const key = join(root, "key.pem"),
  cert = join(root, "cert.pem");
const args = ["-data", join(root, "data"), "-port", "0"];
let proxy, app, browser, upstream;
const password = randomUUID();
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  proxy = https.createServer(
    { key: await readFile(key), cert: await readFile(cert) },
    (req, res) => {
      const r = http.request(
        upstream,
        { method: req.method, path: req.url, headers: req.headers },
        (response) => {
          res.writeHead(response.statusCode, response.headers);
          response.pipe(res);
        },
      );
      r.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      req.pipe(r);
    },
  );
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const origin = "https://localhost:" + proxy.address().port;
  function invoke(extra, input = "") {
    const result = spawnSync(binary, [...args, ...extra], {
      input,
      timeout: process.env.TEST_IMAGE ? 20000 : 4000,
    });
    if (result.error) throw result.error;
    return result.status;
  }
  assert.equal(invoke(["-origin", ""]), 1);
  assert.equal(invoke(["-origin", origin]), 1);
  assert.equal(invoke(["-init-owner", "tester"], password + "\n"), 0);
  assert.equal(invoke(["-init-owner", "tester"], randomUUID() + "\n"), 1);
  assert.equal(invoke(["-origin", origin + "/"]), 1);
  async function start() {
    app = spawn(binary, [...args, "-origin", origin], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    upstream = (await once(app.stdout, "data"))[0].toString().trim();
    assert.match(upstream, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(upstream + "/api/session")).status, 403);
  }
  await start();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium",
  });
  const page = await browser.newPage({
    ignoreHTTPSErrors: true,
    viewport: { width: 360, height: 800 },
  });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.setDefaultTimeout(6000);
  const health = await (await page.request.get(origin + "/healthz")).json();
  assert.equal(
    health.build,
    execFileSync(binary, ["-version"], { encoding: "utf8" }).trim(),
  );
  await page.goto(origin);
  assert.equal(
    await page.evaluate(
      async () => (await fetch("/api/setup", { method: "POST" })).status,
    ),
    404,
  );
  await page.getByLabel("账号").fill("tester");
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await page.getByLabel("记录内容").fill("试用 · 合成记录");
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "__Host-pianke",
  );
  assert(cookie?.secure && cookie.httpOnly && cookie.sameSite === "Strict");
  await page.getByRole("button", { name: "发布" }).click();
  await page.getByText("试用 · 合成记录").waitFor();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const field = (name) => page.getByLabel(name, { exact: true });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await click("个人设置");
  assert.equal(await page.getByText("资料", { exact: true }).count(), 0);
  await click("切换到深色");
  await page.locator('html[data-theme="dark"]').waitFor();
  await page.reload();
  await click("个人设置");
  await page.locator('html[data-theme="dark"]').waitFor();
  if (process.env.PIANKE_SCREENSHOT)
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".settings.png",
    });
  assert.equal(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).backgroundColor,
    ),
    "rgb(23, 20, 16)",
  );
  await click("切换到浅色");
  await page.locator('html[data-theme="light"]').waitFor();
  await click("安全");
  await page.locator("summary").filter({ hasText: "通行密钥" }).click();
  await field("验证当前密码").fill(password);
  await field("密钥名称").fill("测试设备");
  await click("添加通行密钥");
  await page.getByText("已添加通行密钥").waitFor();
  await click("退出登录");
  await click("确认退出");
  await field("账号").waitFor();
  const stopped = once(app, "exit");
  app.kill();
  await stopped;
  const snapshot = join(root, "snapshot");
  execFileSync("python3", ["deploy/snapshot.py", "backup", args[1], snapshot]);
  args[1] = join(root, "restored");
  execFileSync("python3", ["deploy/snapshot.py", "restore", snapshot, args[1]]);
  await start();
  await click("使用通行密钥");
  await page.getByText("试用 · 合成记录").waitFor();
  const other = await browser.newContext({ ignoreHTTPSErrors: true });
  const login = (value) =>
    other.request.post(origin + "/api/login", {
      headers: { Origin: origin },
      data: { name: "tester", password: value },
    });
  assert.equal((await login(password)).status(), 200);
  await click("个人设置");
  await page.locator('html[data-theme="light"]').waitFor();
  await click("关于");
  await page.getByText("发布候选版 · " + health.build).waitFor();
  if (process.argv[2]) {
    const source = page.getByRole("link", { name: "下载对应源码 · AGPL-3.0" });
    await source.waitFor();
    const result = await page.request.get(
      origin + (await source.getAttribute("href")),
    );
    assert.equal(result.status(), 200);
    assert.deepEqual(
      await result.body(),
      await readFile(
        process.env.TEST_IMAGE
          ? "cmd/pianke/web/assets/source.tar.gz"
          : join(binary, "..", "source.tar.gz"),
      ),
    );
  }
  await click("设备");
  await page.locator(".device").nth(1).waitFor();
  await click("退出其他设备");
  await click("确认退出");
  await page.getByText("其他会话已退出").waitFor();
  assert.equal(
    (await other.request.get(origin + "/api/account")).status(),
    401,
  );
  assert.equal((await login(password)).status(), 200);
  await click("安全");
  await page.locator("summary").filter({ hasText: "通行密钥" }).click();
  await field("验证当前密码").fill(password);
  await click("移除");
  await click("确认移除");
  await page.getByText("已移除通行密钥").waitFor();
  const changed = randomUUID();
  await page.locator("summary").filter({ hasText: "修改密码" }).click();
  await field("当前密码").fill(password);
  await field("新密码").fill(changed);
  await field("确认新密码").fill(changed);
  await click("修改密码");
  await click("确认修改");
  await field("账号").waitFor();
  assert.equal(
    (await other.request.get(origin + "/api/account")).status(),
    401,
  );
  assert.equal((await login(password)).status(), 401);
  await click("使用通行密钥");
  await page.getByRole("alert").waitFor();
  await field("账号").fill("tester");
  await field("密码").fill(changed);
  await click("登录");
  await page.getByText("试用 · 合成记录").waitFor();
  await other.close();
  assert.deepEqual(pageErrors, []);
  console.log(
    "PASS one-tap theme, virtual passkey registration/login/removal, session revocation, password rotation",
  );
  await click("个人设置");
  await click("退出登录");
  await click("确认退出");
  await page.getByLabel("账号").waitFor();
  assert.equal((await page.request.get(origin + "/api/entries")).status(), 401);
  console.log(
    "PASS",
    health.build,
    "TLS proxy, CLI setup, host, private session, publish, logout",
  );
} finally {
  await browser?.close();
  proxy?.close();
  if (app && app.exitCode === null && app.signalCode === null) {
    const exit = once(app, "exit");
    app.kill();
    await exit;
  }
  await rm(root, { recursive: true, force: true });
}
