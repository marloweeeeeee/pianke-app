// Two isolated cookie jars, one disposable instance. No external services.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { chromium } from "playwright";

const root = await mkdtemp(join(tmpdir(), "pianke-review-"));
const password = randomUUID(),
  errors = [];
const args = ["-data", root, "-port", "0"];
let app, browser;
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
async function stop() {
  if (app?.exitCode === null && app.signalCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
}
async function start() {
  app = spawn("./bin/pianke", args, { stdio: ["ignore", "pipe", "inherit"] });
  const [data] = await once(app.stdout, "data");
  return data.toString().trim();
}
async function device(url) {
  const p = await browser.newPage({
    viewport: { width: 360, height: 740 },
    timezoneId: "Asia/Shanghai",
  });
  p.setDefaultTimeout(13000);
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(url);
  await p.getByLabel("账号").fill("fixture");
  await p.getByLabel("密码").fill(password);
  await click(p, "登录");
  await p.getByLabel("记录内容").waitFor();
  return p;
}
async function manage(page, name) {
  const item = page
    .locator(name === "恢复" ? ".archiveScroll article" : "main article")
    .filter({ hasText: "海边来信" });
  await item.locator("summary").click();
  await click(item, name);
  if (name === "删除") await click(page, "永久删除");
  await item.waitFor({ state: "detached" });
}
try {
  execFileSync("./bin/pianke", [...args, "-init-owner", "fixture"], {
    input: password,
  });
  execFileSync("python3", [
    "-c",
    `
import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as db:
 db.execute("""WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<10000)
 INSERT INTO entry(uid,created_s,updated_s,body,state,was_reference)
 SELECT printf('10000000-0000-0000-0000-%012d',n),1451606400+n*31550,1451606400+n*31550,'旧日合成记录 '||n,'NORMAL',0 FROM ids""")
`,
    join(root, "pianke.db"),
  ]);
  const origin = await start();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium",
  });
  const reader = await device(origin);
  const writer = await device(origin);
  const act = (name) => click(writer, name);
  const text = writer.getByLabel("记录内容");
  const draft = reader.getByLabel("记录内容");
  await draft.fill("未发布的现场文字");
  await reader.locator("article").nth(29).waitFor();
  const browseStart = performance.now();
  await click(reader, "更早的记录");
  await reader.locator("article").nth(59).waitFor();
  console.log(
    "second page click to DOM (ms)",
    Math.round(performance.now() - browseStart),
  );
  const anchor = reader.getByText("旧日合成记录 9956", { exact: true });
  await anchor.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await reader.locator(".bookmark").waitFor();
  await reader.locator("header.retreat").waitFor({ state: "attached" });
  const top = await anchor.evaluate((n) => n.getBoundingClientRect().top);
  await reader.locator(".bookmark").waitFor({ state: "hidden" });
  await act("足迹");
  await writer.locator(".map.leaflet-container").waitFor();
  await act("地图选点");
  const map = writer.getByRole("region", { name: "足迹地图" });
  await map.click();
  await writer.getByLabel("选点名称").fill("不应保留");
  await act("取消选点");
  await act("动态");
  assert.equal(await writer.getByLabel("移除地点").count(), 0);
  await text.fill("海边来信");
  await act("足迹");
  await writer.locator(".map.leaflet-container").waitFor();
  await act("地图选点");
  await map.click();
  await writer.getByLabel("选点名称").fill("海风公园");
  await act("在这里记录");
  assert.equal(await text.inputValue(), "海边来信");
  const image = await writer.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    return c.toDataURL().split(",")[1];
  });
  await writer.locator(".tools input[type=file]").setInputFiles({
    name: "test.png",
    mimeType: "image/png",
    buffer: Buffer.from(image, "base64"),
  });
  await writer.locator("fieldset .photo").waitFor();
  const syncStart = performance.now();
  await act("发布");
  const article = reader.locator("article").filter({ hasText: "海边来信" });
  await article.waitFor();
  console.log(
    "second session update after publish (ms)",
    Math.round(performance.now() - syncStart),
  );
  await reader.waitForFunction(
    (y) =>
      Math.abs(
        document
          .querySelector('[data-record$="9956"] p')
          .getBoundingClientRect().top - y,
      ) < 3,
    top,
  );
  assert.equal(await draft.inputValue(), "未发布的现场文字");
  await writer.getByLabel("移除地点").waitFor({ state: "detached" });
  await act("足迹");
  await writer.getByRole("button", { name: /海风公园 · 1 条/ }).click();
  await writer.locator("article").filter({ hasText: "海边来信" }).waitFor();
  await act("搜索");
  await writer.locator(".search summary").click();
  await writer.getByLabel("关键词").fill("来信 海边");
  await writer.getByLabel("地点包含").fill("风公");
  await chooseDate("开始日期", "2099-12-01");
  await chooseDate("结束日期", "2001-01-01");
  await writer.getByLabel("有照片").check();
  await act("搜索");
  await writer.getByText("开始日期不能晚于结束日期。").waitFor();
  await chooseDate("开始日期", "2001-01-01");
  await chooseDate("结束日期", "2099-12-01");
  const searchStart = performance.now();
  await act("搜索");
  await writer.getByText("海边来信", { exact: true }).waitFor();
  await writer.locator("article").nth(1).waitFor({ state: "detached" });
  console.log(
    "combined search click to DOM (ms)",
    Math.round(performance.now() - searchStart),
  );
  assert(
    await writer.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await writer.getByLabel("有录音").check();
  await act("搜索");
  await writer.getByText("没有找到相关记录").waitFor();
  await act("清空");
  await writer.locator("article").nth(29).waitFor();
  await act("日历");
  async function chooseDate(label, value) {
    await act(label);
    await chooseMonth("切换年月", value);
    await act(value);
  }
  async function chooseMonth(label, value) {
    const [y, m] = value.split("-").map(Number);
    await act(label);
    const picker = writer.locator(".monthPicker[open]");
    const year = picker.getByRole("button", { name: "选择年份" });
    const initial = parseInt(await year.innerText(), 10);
    if (initial !== y) {
      await year.click();
      let start = Number(
        await picker.locator(".months button").first().innerText(),
      );
      while (y < start || y > start + 11) {
        const previous = start;
        await act(y < start ? "前十二年" : "后十二年");
        start = Number(
          await picker.locator(".months button").first().innerText(),
        );
        assert.notEqual(start, previous);
      }
      await act(String(y));
    }
    await act(m + " 月");
  }
  await chooseMonth("跳转年月", "2018-02");
  await writer
    .locator(".calendar")
    .getByText("2018 年 2 月", { exact: true })
    .waitFor();
  await writer.locator("article").first().waitFor();
  await chooseMonth("跳转年月", "2020-02");
  await writer.locator('.week [aria-label^="2020-02-29"]').click();
  await writer
    .locator(".week button[aria-pressed=true]")
    .filter({ hasText: "29" })
    .waitFor();
  await act("相册");
  await chooseMonth("相册月份", "2018-02");
  await writer.getByText("这个月没有照片。").waitFor();
  const month = await writer.evaluate(() => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  });
  await chooseMonth("相册月份", month);
  await writer.locator(".album img").first().waitFor();
  await act("全部照片");
  await writer.locator(".album img").first().click();
  await act("查看原动态");
  await writer.locator("article").filter({ hasText: "海边来信" }).waitFor();
  assert.equal(await writer.locator("article").count(), 1);
  await act("返回相册");
  await writer.locator(".album img").first().waitFor();
  await act("动态");
  await manage(writer, "归档");
  await article.waitFor({ state: "detached" });
  await reader.context().setOffline(true);
  await act("个人设置");
  await act("数据");
  await act("归档");
  await manage(writer, "恢复");
  await act("关闭设置");
  await reader.context().setOffline(false);
  await article.waitFor();
  await act("动态");
  await manage(writer, "删除");
  await article.waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), "未发布的现场文字");
  assert.deepEqual(errors, []);
  console.log(
    "PASS 10000 entries, bookmark, anchor, two sessions, publish/archive/reconnect/restore/delete, map, filters and album origin",
  );
} finally {
  await browser?.close();
  await stop();
  await rm(root, { recursive: true, force: true });
}
