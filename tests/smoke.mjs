import { checkConfirmation } from "./confirmation.mjs";
import { checkPlayback } from "./playback.mjs";
import { checkPreupload } from "./preupload.mjs";
import { checkUI } from "./ui.mjs";
import { checkMaps } from "./maps.mjs";
import { checkPhone } from "./phone.mjs";
import { download, portable, compare } from "./portable.mjs";
import { checkPhotos } from "./photos.mjs";
// Isolated loopback, generated fixtures and a fresh browser context.
import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const root = await mkdtemp(join(tmpdir(), "pianke-check-"));
let dir = join(root, "live");
let app, origin, browser;
async function start() {
  app = spawn(
    process.env.TEST_IMAGE ? "./tests/container-cli.sh" : "./bin/pianke",
    ["-data", dir, "-port", "0"],
    {
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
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
  const tone = join(root, "tone.wav");
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=6",
    "-ar",
    "48000",
    tone,
  ]);
  browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-file-for-fake-audio-capture=" + tone,
    ],
    executablePath: process.env.CHROMIUM_BIN || "/usr/bin/chromium",
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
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
  assert.match(
    (await fetch(origin + "/assets/manifest.webmanifest")).headers.get(
      "content-type",
    ),
    /^application\/manifest\+json/,
  );
  assert.equal((await fetch(origin + "/api/entries")).status, 401);
  await page.goto(origin);
  await click("创建个人账号");
  await page.getByRole("alert").filter({ hasText: "请填写账号。" }).waitFor();
  await login("创建个人账号");
  await checkUI(page, click);
  assert.equal(
    await page.evaluate(
      async () => (await fetch("/api/entries", { method: "POST" })).status,
    ),
    403,
  );
  assert.equal(
    await page.evaluate(
      async () =>
        (
          await fetch("/api/setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "other", password: "example only" }),
          })
        ).status,
    ),
    409,
  );
  await edit.fill("不会保存的内容");
  await page.reload();
  await edit.waitFor();
  assert.equal(await edit.inputValue(), "");
  const literal = "  今天有风。 🐾\n#片刻 **原文** <img>  ";
  await edit.fill(literal);
  await edit.press("Control+Enter");
  await page.locator("article").waitFor();
  assert.equal(await page.locator("article p").textContent(), literal);
  console.log(
    "PASS account, anonymous denial, CSRF, single owner, no draft, literal text",
  );
  const photos = (
    await page.evaluate(() =>
      ["#36665a", "#bb5430"].map((color) => {
        const c = document.createElement("canvas");
        c.width = 320;
        c.height = 240;
        const ctx = c.getContext("2d");
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 320, 240);
        return c.toDataURL().split(",")[1];
      }),
    )
  ).map((s, i) => ({
    name: i + ".png",
    mimeType: "image/png",
    buffer: Buffer.from(s, "base64"),
  }));
  const touch = await page.context().newCDPSession(page);
  for (let i = 0; i < 5; i++) {
    await page.locator("input[type=file]").setInputFiles(photos);
    const cells = page.locator("fieldset .photo");
    const old = await cells.nth(1).locator("img").getAttribute("src");
    const points = await cells.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      }),
    );
    for (const [type, touchPoints] of [
      ["touchStart", [points[1]]],
      ["touchMove", [points[0]]],
      ["touchEnd", []],
    ]) {
      await touch.send("Input.dispatchTouchEvent", { type, touchPoints });
    }
    await page.waitForFunction(
      (url) =>
        document.querySelector("fieldset .photo img")?.getAttribute("src") ===
        url,
      old,
    );
    await page.getByLabel("预览照片 1").first().tap();
    await page.locator(".yarl__container").waitFor();
    if (i === 0) {
      const glass = await page
        .locator(".journalViewer")
        .evaluate((el) => [
          getComputedStyle(el).backdropFilter,
          getComputedStyle(el.querySelector(".yarl__container"))
            .backgroundColor,
        ]);
      assert.deepEqual(glass, ["blur(10px)", "rgba(249, 245, 237, 0.5)"]);
    }
    await page.keyboard.press("Escape");
    await page.locator(".yarl__container").waitFor({ state: "detached" });
    if (i !== 4) {
      await click("移除照片 2");
      await click("移除照片 1");
    }
  }
  await click("发布");
  await page.locator("article img").first().waitFor();
  const urls = await page
    .locator("article img")
    .evaluateAll((imgs) => imgs.map((i) => i.src));
  assert.equal(urls.length, 2);
  for (const [i, url] of urls.entries()) {
    assert.equal((await fetch(url)).status, 401);
    assert.deepEqual(
      await (await page.request.get(url.split("?")[0])).body(),
      photos[1 - i].buffer,
    );
  }
  for (const width of [360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.locator("input[type=file]").isVisible(), false);
    assert(
      await page
        .locator(".tools button")
        .evaluateAll(
          (els) =>
            els.length === 4 &&
            els.every(
              (el) =>
                el.offsetHeight === 44 && el.offsetTop === els[0].offsetTop,
            ),
        ),
    );
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  // Drop on the first photo of another grid instead of a valid target.
  await page.setViewportSize({ width: 390, height: 1200 });
  await page.locator(".writer input[type=file]").setInputFiles(photos);
  await page.getByLabel("移除照片 2").waitFor();
  const cells = page.locator(".writer .photo img");
  const order = () => cells.evaluateAll((items) => items.map((i) => i.src));
  const initial = await order();
  await page
    .locator(".writer .photo")
    .nth(1)
    .dragTo(page.locator("article .photo").first());
  assert.deepEqual(await order(), initial);
  await click("移除照片 2");
  await click("移除照片 1");
  await page.setViewportSize({ width: 1280, height: 844 });
  if (process.env.PIANKE_SCREENSHOT) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.PIANKE_SCREENSHOT });
  }
  await click("搜索");
  await page.getByLabel("关键词").fill("今天 片刻");
  await page.getByLabel("关键词").press("Enter");
  await page.locator("article img").first().waitFor({ state: "detached" });
  assert.equal(await page.locator("article p").textContent(), literal);
  console.log(
    "PASS photo order, preview, file privacy, responsive widths, search",
  );
  await click("个人设置");
  await click("退出登录");
  await click("确认退出");
  await page.getByLabel("账号").waitFor();
  assert.equal((await page.request.get(urls[0])).status(), 401);
  await stop();
  await start();
  await page.goto(origin);
  await login("登录");
  await page.locator("article img").first().waitFor();
  assert.equal(await page.locator("article").count(), 2);
  for (const url of urls) {
    const preview = await page.request.get(
      origin + new URL(url).pathname + "?size=thumb",
    );
    assert.equal(preview.headers()["content-type"], "image/jpeg");
  }
  await click("相册");
  const album = page.locator(".album img");
  await album.first().waitFor();
  assert.equal(await album.count(), 2);
  assert.equal(
    new URL(await album.first().evaluate((img) => img.src)).pathname,
    new URL(urls[1]).pathname,
  );
  const dateFonts = await page
    .locator(".dated h2 b")
    .first()
    .evaluate((el) => getComputedStyle(el).fontFamily);
  assert.match(dateFonts, /^Georgia/);
  assert.equal(
    (await page.request.get(origin + "/assets/paper.svg")).status(),
    200,
  );
  await album.first().tap();
  await page.locator(".yarl__slide_current img").first().tap();
  await page.locator(".yarl__container").waitFor({ state: "detached" });
  await click("动态");
  async function action(label, article = page.locator("article").first()) {
    await article.locator("summary").click();
    await article.getByRole("button", { name: label, exact: true }).click();
  }
  await page.setViewportSize({ width: 360, height: 844 });
  await click("日历");
  await page.getByText(/2 条记录.*2 张照片/).waitFor();
  await page.locator(".week button[aria-pressed=true]").click();
  await page.reload();
  await page.locator(".calendar").waitFor();
  await page.locator("article img").first().waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  if (process.env.PIANKE_SCREENSHOT)
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".calendar.png",
    });
  await click("上个月");
  await page.getByText("这一天没有记录。").waitFor();
  await click("今天");
  await click("搜索");
  await page.getByLabel("关键词").fill("今天 今天 片刻");
  await page.getByLabel("关键词").press("Enter");
  await page.locator("article img").first().waitFor({ state: "detached" });
  assert.equal(await page.locator("article p").textContent(), literal);
  await click("动态");
  await page.locator("article img").first().waitFor();
  await page.setViewportSize({ width: 390, height: 480 });
  await page.evaluate(() => window.scrollTo(0, 8));
  const before = await page.evaluate(() => scrollY);
  const mainTop = await page
    .locator("main.home")
    .evaluate((el) => el.getBoundingClientRect().top);
  assert.equal(before, 8);
  await page
    .getByLabel("回看")
    .getByText("归档")
    .waitFor({ state: "detached" });
  await click("个人设置");
  const panel = page.locator("dialog.settings");
  await panel.locator("summary").filter({ hasText: "修改密码" }).click();
  await panel.locator(".settingsContent").hover();
  await page.mouse.wheel(0, 1500);
  await page.waitForFunction(
    () => document.querySelector(".settingsContent").scrollTop > 0,
  );
  await page.mouse.move(2, 2);
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(200);
  assert.equal(
    await page
      .locator("main.home")
      .evaluate((el) => el.getBoundingClientRect().top),
    mainTop,
  );
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await page.waitForFunction(
    () => !document.body.classList.contains("settings-open"),
  );
  assert.equal(await page.evaluate(() => scrollY), before);
  await page.setViewportSize({ width: 390, height: 844 });
  await action("归档");
  await page.locator("article img").first().waitFor({ state: "detached" });
  await click("个人设置");
  await click("数据");
  await click("归档");
  const archive = page.locator(".archiveScroll");
  await archive.locator("article img").first().waitFor();
  if (process.env.PIANKE_SCREENSHOT)
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".archive.png",
    });
  await archive.locator("article img").first().click();
  await page.locator("dialog.settings .journalViewer img").first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".journalViewer").waitFor({ state: "detached" });
  await click("搜索归档");
  await archive.getByLabel("关键词").fill("找不到的合成样本");
  await archive.getByLabel("关键词").press("Enter");
  await archive.getByText("没有找到相关记录").waitFor();
  await click("关闭搜索");
  await archive.locator("article img").first().waitFor();
  await action("恢复");
  await archive.locator("article img").first().waitFor({ state: "detached" });
  await click("关闭设置");
  await page.locator("article img").first().waitFor();
  await action("引用");
  await edit.fill("今天又想起这张照片。");
  await edit.press("Control+Enter");
  await page.locator("article blockquote img").nth(1).waitFor();
  const backup = join(root, "backup");
  const copy = (mode, src, dest) =>
    execFileSync("python3", ["deploy/snapshot.py", mode, src, dest], {
      stdio: "pipe",
    });
  assert.throws(() => copy("backup", dir, backup));
  await stop();
  copy("backup", dir, backup);
  dir = join(root, "restored");
  copy("restore", backup, dir);
  assert.throws(() => copy("restore", backup, dir));
  execFileSync("python3", [
    "-c",
    "import sys,pathlib;next((pathlib.Path(sys.argv[1])/'objects').iterdir()).write_bytes(b'bad')",
    backup,
  ]);
  assert.throws(() => copy("restore", backup, join(root, "bad")));
  await start();
  await page.goto(origin);
  await login("登录");
  await page.locator("article blockquote img").nth(1).waitFor();
  for (const [i, url] of urls.entries())
    assert.deepEqual(
      await (await page.request.get(origin + new URL(url).pathname)).body(),
      photos[1 - i].buffer,
    );
  const future = new Date();
  future.setFullYear(future.getFullYear() + 4);
  await page.clock.setFixedTime(future);
  await page.reload();
  await page.getByText(/往年今日/).waitFor();
  await click("暂停轮播");
  await page.locator(".memory button").first().click();
  await page.locator("article blockquote img").nth(1).waitFor();
  await click("动态");
  await page.locator("article blockquote img").nth(1).waitFor();
  async function removeOriginal() {
    const a = page.locator("article").nth(1);
    await a.locator("summary").click();
    await a.getByRole("button", { name: "删除", exact: true }).click();
  }
  let deletes = 0;
  const countDeletes = (r) => {
    if (
      r.url().endsWith("/api/manage") &&
      r.postDataJSON()?.action === "delete"
    )
      deletes++;
  };
  page.on("request", countDeletes);
  await removeOriginal();
  const prompt = page.getByRole("dialog", { name: "删除这条记录？" });
  await prompt.waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    "取消",
  );
  if (process.env.PIANKE_SCREENSHOT) {
    await page.waitForTimeout(250);
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".delete.png",
    });
  }
  await page.keyboard.press("Escape");
  await prompt.waitFor({ state: "detached" });
  await removeOriginal();
  await prompt.getByText("取消").tap();
  await prompt.waitFor({ state: "hidden" });
  assert.equal(
    await page
      .locator("article")
      .nth(1)
      .locator("summary")
      .evaluate((el) => getComputedStyle(el).outlineStyle),
    "none",
  );
  assert.equal(await page.locator("article").count(), 3);
  await removeOriginal();
  await page.mouse.click(3, 3);
  await prompt.waitFor({ state: "hidden" });
  assert.equal(deletes, 0);
  await removeOriginal();
  await prompt.getByText("永久删除").evaluate((b) => {
    b.click();
    b.click();
  });
  await page.locator("article img").first().waitFor({ state: "detached" });
  await page.getByText("原记录已删除").waitFor();
  page.off("request", countDeletes);
  assert.equal(deletes, 1);
  console.log(
    "PASS v0.3 calendar, date search, reference, offline restore, corrupt media rejection, deleted source",
  );
  const path = new URL(urls[0]).pathname;
  for (const suffix of ["", "?size=thumb"])
    assert.equal(
      (await page.request.get(origin + path + suffix)).status(),
      404,
    );
  console.log(
    "PASS v0.2 album, thumbnail, tap to close, archive, restore, delete and file revocation",
  );
  await page.context().grantPermissions([], { origin });
  await click("开始录音");
  await page.getByText(/无法录音/).waitFor();
  await click("选择地点");
  await page.getByText(/定位未成功/).waitFor();
  await page.getByLabel("搜索地点").fill("Shanghai");
  await page.locator(".cityChoice").filter({ hasText: /上海/ }).first().click();
  await click("移除地点");
  await page
    .context()
    .grantPermissions(["microphone", "geolocation"], { origin });
  await page.context().setGeolocation({ latitude: 31.23, longitude: 121.47 });
  await page.setViewportSize({ width: 360, height: 844 });
  const outside = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== origin)
      outside.push(r.url());
  });
  const record = async (long = false) => {
    await click("开始录音");
    await page.getByText(/^0:0[1-9] \/ 3:00/).waitFor();
    if (long) await page.getByText(/^0:05 /).waitFor();
    await click("停止录音");
    await click("试听录音");
    await click("暂停录音");
  };
  await click("开始录音");
  await click("取消录音");
  await record();
  await click("移除录音");
  await record(true);
  await click("选择地点");
  await click("当前位置");
  await click("发布");
  const audio = page.locator("article .player").first();
  await audio.waitFor({ state: "attached" });
  await checkPlayback(page);
  const audioPath = await audio.getAttribute("data-src");
  const originalAudio = await (
    await page.request.get(origin + audioPath)
  ).body();
  const range = await page.request.get(origin + audioPath, {
    headers: { Range: "bytes=0-43" },
  });
  assert.equal(range.status(), 206);
  assert.equal((await range.body()).length, 44);
  assert.equal((await fetch(origin + audioPath)).status, 401);
  assert.equal((await fetch(origin + "/api/places")).status, 401);
  assert.equal(
    (
      await page.request.get(origin + audioPath.replace("/audio/", "/photos/"))
    ).status(),
    404,
  );
  await click("足迹");
  await page.locator(".coast:visible").first().waitFor();
  assert.equal(
    await page.getByRole("button", { name: "使用天地图" }).count(),
    0,
  );
  await page.locator(".pin").first().click();
  await audio.waitFor({ state: "attached" });
  assert.equal(await page.locator("article").count(), 1);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  if (process.env.PIANKE_SCREENSHOT)
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".places.png",
    });
  await click("动态");
  await audio.waitFor({ state: "attached" });
  assert.deepEqual(outside, []);
  await stop();
  const snap = join(root, "sounds");
  copy("backup", dir, snap);
  dir = join(root, "sounds-restored");
  copy("restore", snap, dir);
  await start();
  await page.goto(origin);
  await login("登录");
  await audio.waitFor({ state: "attached" });
  await page
    .locator("article .place")
    .filter({ hasText: /当前位置/ })
    .waitFor();
  assert.equal(await audio.getAttribute("data-src"), audioPath);
  assert.deepEqual(
    await (await page.request.get(origin + audioPath)).body(),
    originalAudio,
  );
  await action("引用");
  await page.locator("fieldset blockquote .player").waitFor();
  await edit.fill("听见那天的风");
  await edit.press("Control+Enter");
  const quote = page
    .locator("article blockquote")
    .filter({ has: page.locator(".player") });
  await quote.waitFor();
  await quote
    .locator(".place")
    .filter({ hasText: /当前位置/ })
    .waitFor();
  assert.equal(
    await quote.locator(".player").getAttribute("data-src"),
    audioPath,
  );
  await quote.getByRole("button", { name: "播放录音" }).click();
  await quote.getByRole("button", { name: "暂停录音" }).click();
  await quote.getByRole("slider").tap();
  const fraction = await quote
    .getByRole("slider")
    .evaluate((el) => el.valueAsNumber / Number(el.max));
  assert(fraction > 0.4 && fraction < 0.6);
  await quote.getByRole("slider").press("Home");
  assert.equal(
    await quote.getByRole("slider").evaluate((el) => el.valueAsNumber),
    0,
  );
  if (process.env.PIANKE_SCREENSHOT) {
    await quote.locator("time").tap();
    await quote.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(1400);
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".audio.png",
    });
  }
  const sourceArticle = page.locator("article").nth(1);
  await sourceArticle.locator("summary").click();
  await sourceArticle
    .getByRole("button", { name: "归档", exact: true })
    .click();
  await page.locator("article > .player").waitFor({ state: "detached" });
  await quote.waitFor();
  await click("足迹");
  await page.getByText(/发记录时选一个地点/).waitFor();
  await click("动态");
  await page.locator(".tools input[type=file]").setInputFiles(photos);
  await page.locator("fieldset .photo").nth(1).waitFor();
  await page.context().grantPermissions(["geolocation"], { origin });
  await click("选择地点");
  await click("当前位置");
  await edit.fill("离线样本 </script><script>throw 42</script>");
  await click("发布");
  await page.locator("article img").nth(1).waitFor();
  const rebuilt = await portable(browser, page, root, dir, password);
  await stop();
  dir = rebuilt;
  await start();
  await page.goto(origin);
  await login("登录");
  await page.locator("article img").nth(1).waitFor();
  await download(page, join(root, "again.zip"));
  compare(root);
  await stop();
  dir = join(root, "recovery");
  await start();
  await page.goto(origin);
  await login("登录");
  await quote.waitFor();
  assert.deepEqual(
    await (await page.request.get(origin + audioPath)).body(),
    originalAudio,
  );

  await click("个人设置");
  await click("数据");
  await click("归档");
  await page.getByRole("heading", { name: "归档" }).waitFor();
  const archived = page.locator(".archiveReader article").filter({
    has: page.locator(`.player[data-src="${audioPath}"]`),
  });
  await archived.waitFor();
  await action("删除", archived);
  await click("永久删除");
  await archived.waitFor({ state: "detached" });
  assert.equal((await page.request.get(origin + audioPath)).status(), 404);
  console.log(
    "PASS v0.4 microphone, location, private range, local map, snapshot, archive and deletion",
  );
  await click("关闭设置");
  await checkPhotos(page, photos);
  await checkPhone(page, root);
  await page
    .locator(".tools input[type=file]")
    .setInputFiles([...photos, photos[0]]);
  await page.locator("fieldset .photo").nth(2).waitFor();
  await edit.fill("那天下午，光落在窗边。");
  await click("发布");
  const recent = page.locator("article").first();
  await recent.getByText("那天下午，光落在窗边。").waitFor();
  const originals = await recent
    .locator("img")
    .evaluateAll((imgs) => imgs.map((img) => img.src));
  assert.equal(originals.length, 3);
  await action("引用");
  await page.locator("fieldset blockquote img").nth(2).waitFor();
  await edit.fill("又想起那一天。");
  await edit.press("Control+Enter");
  const quoted = recent.locator("blockquote");
  await quoted.locator("img").nth(2).waitFor();
  assert.deepEqual(
    await quoted
      .locator("img")
      .evaluateAll((imgs) => imgs.map((img) => img.src)),
    originals,
  );
  if (process.env.PIANKE_SCREENSHOT)
    await page.screenshot({
      path: process.env.PIANKE_SCREENSHOT + ".reference.png",
    });
  await quoted.getByLabel("预览照片 3").click();
  await page.locator(".yarl__slide_current img").first().waitFor();
  await page.keyboard.press("Escape");
  console.log(
    "PASS complete three-photo reference, order, lightbox, audio playback, location",
  );

  assert.deepEqual(errors, []);
  await checkMaps(browser, origin, root, password);
  // .pending belongs to the whole instance. A prior removal can abort the
  // response after staging but before the editor learns the discard ticket.
  await page.close();
  await stop();
  dir = join(root, "preupload");
  await start();
  const isolated = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  isolated.on("pageerror", (e) => errors.push(e.message));
  isolated.setDefaultTimeout(6500);
  await isolated.goto(origin);
  await isolated.getByLabel("账号").fill("test-owner");
  await isolated.getByLabel("密码").fill(password);
  await isolated.getByRole("button", { name: "创建个人账号" }).click();
  await isolated.getByLabel("记录内容").waitFor();
  await checkPreupload(isolated, origin, dir, photos);
  await checkConfirmation(isolated, origin, photos[0]);
  assert.deepEqual(errors, []);
  console.log("PASS logout, restart, password login, persistence");
} finally {
  await browser?.close();
  await stop();
  await rm(root, { recursive: true, force: true });
}
