// Isolated loopback, generated fixtures and a fresh browser context.
import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const root = await mkdtemp(join(tmpdir(), "pianke-check-"));
let dir = join(root, "live");
let app, origin, browser;
async function start() {
  app = spawn("./bin/pianke", ["-data", dir, "-port", "0"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  origin = await Promise.race([
    once(app.stdout, "data").then(([b]) => b.toString().trim()),
    once(app, "exit").then(() => {
      if (app.exitCode) throw Error("service failed");
    }),
  ]);
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
}
async function stop() {
  if (app?.exitCode === null && app.signalCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
}
try {
  await start();
  browser = await chromium.launch({
    args: ["--use-fake-device-for-media-stream"],
    executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium",
  });
  const browserCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await browserCtx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6500);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const edit = page.getByLabel("记录内容");
  const password = randomUUID();
  async function login(action) {
    await page.getByLabel("账号").fill("test-owner");
    await page.getByLabel("密码").fill(password);
    await click(action);
    await edit.waitFor();
  }
  assert.equal((await fetch(origin + "/api/entries")).status, 401);
  await page.goto(origin);
  await login("创建个人账号");
  page.setDefaultTimeout(30000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 80,
    uploadThroughput: 400000,
    downloadThroughput: 5000000,
  });
  const other = await page.context().newPage();
  await other.goto(origin);
  await other.getByLabel("记录内容").fill("另外一个页面记录");
  const startTime = Date.now();
  const testPhoto = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 800;
    c.height = 600;
    const ctx = c.getContext("2d"),
      im = ctx.createImageData(800, 600);
    for (let i = 0; i < im.data.length; i += 4) {
      im.data[i] = Math.random() * 255;
      im.data[i + 1] = i % 256;
      im.data[i + 2] = 175;
      im.data[i + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    return c.toDataURL("image/jpeg", 0.85).split(",")[1];
  });
  const files = Array.from({ length: 8 }, (_, i) => ({
    name: i + ".jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from(testPhoto, "base64"),
  }));
  let staged = 0,
    writes = 0;
  const ready = Promise.withResolvers();
  page.on("response", (r) => {
    if (r.url().endsWith("/api/stage") && r.status() === 200 && ++staged === 8)
      ready.resolve();
    if (r.url().endsWith("/api/entries") && r.request().method() === "POST")
      writes++;
  });
  const file = page.locator(".tools input[type=file]");
  await file.setInputFiles(files);
  await page.locator(".writer .photo").nth(7).waitFor();
  await page.waitForTimeout(220);
  const res = other.waitForResponse(
    (r) => r.url().endsWith("/api/entries") && r.request().method() === "POST",
  );
  await other.getByRole("button", { name: "发布", exact: true }).click();
  assert.equal((await res).status(), 200);
  await other
    .locator("article")
    .filter({ hasText: "另外一个页面记录" })
    .waitFor();
  await other.close();
  await edit.fill("傍晚在江边走了十分钟。");
  await click("选择地点");
  await page.getByLabel("搜索地点").fill("Shanghai");
  await page.getByLabel("搜索地点").press("Enter");
  await page.locator(".cityChoice").filter({ hasText: /上海/ }).first().tap();
  await click("个人设置");
  await click("数据");
  await click("归档");
  await page.getByText("还没有归档的记录。").waitFor();
  await click("返回数据");
  await click("关闭设置");
  await page.getByLabel("移除地点").waitFor();
  await Promise.race([ready.promise, page.waitForTimeout(16000)]);
  console.log({
    bytes: files[0].buffer.length * 8,
    preparation: Date.now() - startTime,
    staged,
    writes,
  });
  assert.equal(writes, 0);
  assert.equal(staged, 8);
  const post = page.waitForResponse(
    (r) => r.url().endsWith("/api/entries") && r.request().method() === "POST",
  );
  const clock = Date.now();
  await click("发布");
  const response = await post;
  const ack = Date.now() - clock;
  await page.locator("article img").nth(7).waitFor();
  console.log({
    ack,
    visible: Date.now() - clock,
    payload: response.request().postDataBuffer()?.length,
    writes,
  });
  await page
    .locator("article small.place")
    .filter({ hasText: /上海/ })
    .waitFor();
  await click("相册");
  await page.locator(".album img").nth(7).click();
  await page.locator(".journalViewer").waitFor();
  await page.keyboard.press("Escape");
  await click("动态");
  await click("搜索");
  await page.getByLabel("关键词").fill("江边");
  await page.getByLabel("关键词").press("Enter");
  await page.locator("article img").nth(7).waitFor();
  await click("关闭搜索");
  await click("个人设置");
  await click("退出登录");
  await click("确认退出");
  await login("登录");
  await page.locator("article img").nth(7).waitFor();
  assert.equal(writes, 1);
  assert.deepEqual(errors, []);
  console.log(
    "PASS mobile slow network 8-photo, location, settings, album, search and relogin",
  );
} finally {
  await browser?.close();
  await stop();
  await rm(root, { recursive: true, force: true });
}
