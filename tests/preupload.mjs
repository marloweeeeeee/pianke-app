import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

// Exercise the same editor across tab changes, removal and a slow response.
export async function checkPreupload(page, origin, dir, photos) {
  const writer = page.locator(".writer");
  const file = writer.locator("input[type=file]");
  const text = writer.locator("textarea");
  const publish = writer.getByRole("button", { name: "发布", exact: true });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const pending = () => readdir(join(dir, "objects", ".pending"));
  const posts = [];
  const track = (r) => {
    if (r.url() === origin + "/api/entries" && r.method() === "POST")
      posts.push(r);
  };
  page.on("request", track);
  const reply = (path) =>
    page.waitForResponse(
      (r) =>
        r.url() === origin + "/api/" + path && r.request().method() === "POST",
    );
  const before = await (await page.request.get(origin + "/api/storage")).json();
  assert.deepEqual(await pending(), []);
  const stage = reply("stage");
  await file.setInputFiles(photos[0]);
  const response = await stage;
  assert.equal(response.status(), 200);
  const { ticket } = await response.json();
  assert.equal((await pending()).length, 2);
  assert.equal(
    (await page.request.get(origin + "/api/photos/" + ticket)).status(),
    404,
  );
  const after = await (await page.request.get(origin + "/api/storage")).json();
  assert.equal(after.photos, before.photos);
  assert.equal(after.entries, before.entries);
  await click("相册");
  await click("动态");
  await writer.locator(".photo").waitFor();
  const cleared = reply("discard");
  await click("移除照片 1");
  assert.equal((await cleared).status(), 204);
  assert.deepEqual(await pending(), []);
  assert.equal(posts.length, 0);
  // Hold the ticket after the server has committed the temporary files.
  const staged = Promise.withResolvers(),
    deliver = Promise.withResolvers();
  await page.route(
    "**/api/stage",
    async (route) => {
      const response = await route.fetch();
      staged.resolve(response.status());
      await deliver.promise;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await file.setInputFiles(photos[0]);
  assert.equal(await staged.promise, 200);
  assert.equal((await pending()).length, 2);
  const discarded = reply("discard");
  await click("移除照片 1");
  deliver.resolve();
  assert.equal((await discarded).status(), 204);
  assert.deepEqual(await pending(), []);
  assert.equal(posts.length, 0);
  const slow = Promise.withResolvers(),
    started = Promise.withResolvers();
  await page.route(
    "**/api/stage",
    async (route) => {
      started.resolve();
      await slow.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await file.setInputFiles(photos);
  await started.promise;
  await click("前移照片 2");
  await text.fill("走到湖边，风停了。");
  await click("选择地点");
  await page.getByLabel("搜索地点").fill("Shanghai");
  await page.getByLabel("搜索地点").press("Enter");
  await page.locator(".cityChoice").filter({ hasText: /上海/ }).first().tap();
  await writer.getByLabel("移除地点").waitFor();
  await publish.tap();
  assert.equal(await writer.locator(".primary").innerText(), "发布中…");
  assert.equal(posts.length, 0);
  slow.resolve();
  const recent = page
    .locator("article")
    .filter({ hasText: "走到湖边，风停了。" });
  await recent.locator("img").nth(1).waitFor();
  await recent.locator(".place").filter({ hasText: /上海/ }).waitFor();
  for (const [i, url] of (
    await recent
      .locator("img")
      .evaluateAll((imgs) => imgs.map((img) => img.src.split("?")[0]))
  ).entries()) {
    assert.deepEqual(
      await (await page.request.get(url)).body(),
      photos[1 - i].buffer,
    );
  }
  assert.equal(posts.length, 1);
  const body = posts[0].postDataBuffer().toString();
  assert.equal((body.match(/name="staged"/g) || []).length, 2);
  assert(!body.includes('name="photo"'));
  assert.deepEqual(await pending(), []);
  // Simulate expiry after a successful upload. Only a definitive 410
  // may trigger fallback with the same identity and retained local file.
  const expired = reply("stage");
  await file.setInputFiles(photos[0]);
  const old = await expired;
  const csrf = old.request().headers()["x-csrf"];
  const drop = await page.request.post(origin + "/api/discard", {
    headers: { "X-CSRF": csrf, Origin: origin },
    data: { tickets: [(await old.json()).ticket] },
  });
  assert.equal(drop.status(), 204);
  await text.fill("过期后仍能发布");
  await publish.tap();
  await page
    .locator("article")
    .filter({ hasText: "过期后仍能发布" })
    .locator("img")
    .waitFor();
  assert.equal(posts.length, 3);
  assert.equal((await posts[1].response()).status(), 410);
  const restored = await page
    .locator("article")
    .filter({ hasText: "过期后仍能发布" })
    .locator("img")
    .evaluate((img) => img.src.split("?")[0]);
  assert.deepEqual(
    await (await page.request.get(restored)).body(),
    photos[0].buffer,
  );
  assert.equal(
    await page.getByText("过期后仍能发布", { exact: true }).count(),
    1,
  );
  page.off("request", track);
  console.log(
    "PASS select, album, discard, slow staging, reorder, location, publish with tickets and expired fallback",
  );
}
