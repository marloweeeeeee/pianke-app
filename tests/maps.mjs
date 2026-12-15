import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";

// No credentials or requests to actual providers. Browser uses the ordinary
// session endpoint with two capabilities enabled for this isolated page.
export async function checkMaps(browser, origin, root, password) {
  const source = join(root, "v2.env"),
    out = join(root, "maps.conf");
  await writeFile(
    source,
    "AMAP_WEB_SERVICE_KEY=sample-amap-key\nTIANDITU_BROWSER_KEY='sample-tile-key'\nAMAP_JS_API_KEY=sample-js-key\nAMAP_JS_SECURITY_CODE=sample-security-code\nOTHER=ignored",
  );
  const run = (...args) =>
    execFileSync("python3", ["deploy/maps.py", source, ...args], {
      stdio: "pipe",
    }).toString();
  assert(!run("--dry-run").includes("sample-"));
  await assert.rejects(stat(out));
  assert(!run("--output", out).includes("sample-"));
  assert.equal((await stat(out)).mode & 0o777, 0o600);
  assert(!String(await readFile(out)).includes("ignored"));
  assert.throws(() => run("--output", out));
  const page = await browser.newPage({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  page.setDefaultTimeout(8000);
  let calls = 0,
    tiles = 0;
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  try {
    await page.route("**/api/session", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      if (json.csrf) json.maps = { amap: true, tiandituKey: "test+key&x" };
      await route.fulfill({ response, json });
    });
    await page.route("**/api/map/places", async (route) => {
      const req = route.request();
      assert(req.headers()["x-csrf"]);
      const data = req.postDataJSON();
      calls++;
      if (data.kind === "text") assert.equal(data.term, "西湖");
      else {
        assert.equal(data.kind, "around");
        assert(Math.abs(data.point[0] - 120.15) < 0.02);
        assert.notEqual(data.point[0], 120.15);
      }
      await route.fulfill({
        json: [
          { name: "杭州市 · 模拟湖畔", latitude: 30.25, longitude: 120.15 },
          { name: "模拟码头", latitude: 30.25001, longitude: 120.15001 },
        ],
      });
    });
    const layers = new Set();
    const proxies = [];
    page.on("request", (r) => {
      if (r.url().startsWith(origin + "/api/map/tile")) proxies.push(r.url());
    });
    await page.route("https://t0.tianditu.gov.cn/**", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const q = url.searchParams,
        layer = q.get("LAYER");
      assert.equal(req.headers().referer, origin + "/");
      assert.equal(q.get("tk"), "test+key&x");
      assert.equal(q.get("REQUEST"), "GetTile");
      assert.equal(q.get("TILEMATRIXSET"), "w");
      assert.equal(url.pathname, "/" + layer + "_w/wmts");
      for (const name of ["TILEMATRIX", "TILECOL", "TILEROW"])
        assert.match(q.get(name), /^\d+$/);
      layers.add(layer);
      tiles++;
      await route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
    });
    await page.goto(origin);
    await page.getByLabel("账号").fill("test-owner");
    await page.getByLabel("密码").fill(password);
    await click("登录");
    assert.equal(calls, 0);
    await page.context().grantPermissions(["geolocation"], { origin });
    await page.context().setGeolocation({ latitude: 30.25, longitude: 120.15 });
    await click("选择地点");
    await click("杭州市 · 模拟湖畔");
    assert.equal(calls, 1);
    await click("移除地点");
    await click("选择地点");
    await page
      .locator(".location .cityChoice")
      .filter({ hasText: "杭州市 · 模拟湖畔" })
      .waitFor();
    assert.equal(await page.locator(".location input").count(), 1);
    await page.getByLabel("搜索地点").fill("西湖");
    assert.equal(calls, 2);
    await page
      .locator(".location")
      .getByRole("button", { name: "搜索", exact: true })
      .click();
    await click("杭州市 · 模拟湖畔");
    assert.equal(calls, 3);
    await click("移除地点");
    await click("选择地点");
    await page.locator(".location").getByText("杭州市 · 模拟湖畔").waitFor();
    await page.keyboard.press("Escape");
    await page.locator("dialog.location").waitFor({ state: "detached" });
    assert.equal(await page.getByLabel("移除地点").count(), 0);
    for (const name of ["杭州市 · 模拟湖畔", "模拟码头"]) {
      await click("选择地点");
      await click(name);
      await page.getByLabel("记录内容").fill("记录于" + name);
      await click("发布");
      await page.getByText("记录于" + name, { exact: true }).waitFor();
    }
    await page
      .locator("article small.place")
      .filter({ hasText: "杭州市 · 模拟湖畔" })
      .first()
      .waitFor();
    await click("足迹");
    const pin = page.locator(".pin").filter({ hasText: /^2$/ }).first();
    await pin.click();
    const sheet = page.getByRole("region", { name: "足迹动态" });
    await sheet.locator("article").nth(1).waitFor();
    assert.deepEqual(await sheet.locator("article p").allTextContents(), [
      "记录于模拟码头",
      "记录于杭州市 · 模拟湖畔",
    ]);
    assert.equal(await page.getByLabel("查找地点").count(), 0);
    await click("关闭足迹动态");
    await sheet.waitFor({ state: "detached" });
    await pin.click();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "使用天地图" }).waitFor();
    await page
      .getByText("开启后浏览器直连天地图，对方可见你的 IP 和查看区域。")
      .waitFor();
    assert.equal(tiles, 0);
    await click("使用天地图");
    await page.locator(".leaflet-tile-loaded").first().waitFor();
    await page
      .locator('.leaflet-tile-loaded[src*="/cva_w/"]')
      .first()
      .waitFor();
    await page
      .locator('.leaflet-tile-loaded[src*="/vec_w/"]')
      .first()
      .waitFor();
    assert.deepEqual(layers, new Set(["vec", "cva"]));
    assert.deepEqual(proxies, []);
    await click("切回离线地图");
    await page.locator(".coast:visible").first().waitFor();
    assert.equal(await page.locator(".leaflet-tile").count(), 0);
    await click("动态");
    const posts = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url() === origin + "/api/entries")
        posts.push(r);
    });
    const photo = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      return canvas.toDataURL().split(",")[1];
    });
    await page.locator(".tools input[type=file]").setInputFiles({
      name: "lake.png",
      mimeType: "image/png",
      buffer: Buffer.from(photo, "base64"),
    });
    const writer = page.locator(".writer");
    await writer.locator(".photo").waitFor();
    const picker = page.locator("dialog.location");
    for (const method of ["Enter", "tap"]) {
      await click("选择地点");
      await picker.locator(".cityChoice").first().waitFor();
      const field = picker.getByLabel("搜索地点");
      await field.fill("西湖");
      if (method === "tap")
        await picker.getByRole("button", { name: "搜索", exact: true }).tap();
      else await field.press("Enter");
      const result = picker.getByRole("button", { name: "杭州市 · 模拟湖畔" });
      await result.waitFor();
      assert.equal(posts.length, 0, "搜索地点不能发布照片");
      if (method === "Enter") await picker.getByLabel("关闭地点选择").tap();
      else await result.tap();
      await picker.waitFor({ state: "detached" });
      assert.equal(posts.length, 0, "关闭或选中地点不能发布照片");
      await writer.locator(".photo").waitFor();
    }
    await writer.getByLabel("移除地点").waitFor();
    assert.equal(posts.length, 0);
    await writer.getByRole("button", { name: "发布", exact: true }).tap();
    await writer.locator(".photo").waitFor({ state: "detached" });
    assert.equal(posts.length, 1);
    const latest = page.locator("article").first();
    await latest.locator("img").waitFor();
    await latest
      .locator("small.place")
      .filter({ hasText: "杭州市 · 模拟湖畔" })
      .waitFor();
    const text = writer.getByLabel("记录内容");
    await text.fill("只搜索，不发布");
    await click("选择地点");
    await picker.locator(".cityChoice").first().waitFor();
    await picker.getByLabel("搜索地点").fill("西湖");
    await picker.getByLabel("搜索地点").press("Enter");
    await picker.getByRole("button", { name: "模拟码头" }).tap();
    await writer.getByLabel("移除地点").waitFor();
    assert.equal(await text.inputValue(), "只搜索，不发布");
    assert.equal(posts.length, 1);
    await text.fill("");
    await click("移除地点");
    await page
      .context()
      .grantPermissions(["microphone", "geolocation"], { origin });
    await click("开始录音");
    await page.getByText(/^0:0[1-9] \/ 3:00/).waitFor();
    await click("停止录音");
    await writer.getByLabel("试听录音").waitFor();
    await click("选择地点");
    await picker.locator(".cityChoice").first().waitFor();
    await picker.getByLabel("搜索地点").fill("西湖");
    await picker.getByRole("button", { name: "搜索", exact: true }).tap();
    await picker.getByRole("button", { name: "模拟码头" }).tap();
    await writer.getByLabel("移除地点").waitFor();
    await writer.getByLabel("试听录音").waitFor();
    assert.equal(posts.length, 1, "录音后搜索地点不能发布");
    await click("移除录音");
    console.log(
      "PASS photo + place search, cancel and selection: no POST before explicit publish, one record with both",
    );
    console.log(
      "PASS private map settings, opt-in tiles, AMap one-tap nearby, explicit search and coordinate transform",
    );
  } finally {
    await page.close();
  }
}
