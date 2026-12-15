import exifr from "exifr";
import { readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { download } from "./portable.mjs";

// Synthetic HEVC camera image and two downloads with misleading names/types.
export async function checkPhone(page, root) {
  const file = page.locator(".tools input[type=file]");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const prompts = [];
  const dismiss = (d) => {
    prompts.push(d.message());
    return d.dismiss();
  };
  page.on("dialog", dismiss);
  const webp = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 1600;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#b81515";
    ctx.fillRect(0, 0, 1600, 1600);
    return c.toDataURL("image/webp").split(",")[1];
  });
  // Hold the last decode to make the intermediate UI deterministic.
  await page.evaluate(() => {
    const decode = Image.prototype.decode;
    let calls = 0;
    Image.prototype.decode = async function () {
      if (++calls === 3)
        await new Promise((resolve) => {
          window.resumePhoto = () => {
            Image.prototype.decode = decode;
            resolve();
          };
        });
      return decode.call(this);
    };
  });
  await file.setInputFiles([
    {
      name: "image",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(webp, "base64"),
    },
    {
      name: "image.jpg",
      mimeType: "image/jpeg",
      buffer: await readFile("tests/fixtures/download.avif"),
    },
    {
      name: "IMG_1234.HEIC",
      mimeType: "image/heif",
      buffer: await readFile("tests/fixtures/camera.heic"),
    },
  ]);
  await page.waitForFunction(() => !!window.resumePhoto);
  await page.locator("fieldset .photo").nth(1).waitFor();
  assert.equal(await page.locator(".preparing").count(), 1);
  await page.getByLabel("记录内容").fill("三张合成照片");
  let posts = 0;
  await page.route("**/api/entries", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    await route.fulfill({ status: 413 });
  });
  await click("发布");
  assert(await page.locator(".tools .primary").isDisabled());
  assert.equal(posts, 0);
  await page.evaluate(() => window.resumePhoto());
  await page
    .getByRole("alert")
    .filter({ hasText: "上传内容超过" })
    .waitFor({ timeout: 45000 });
  assert.equal(posts, 1);
  assert.equal(await page.locator("fieldset .photo").count(), 3);
  assert.equal(await page.getByLabel("记录内容").inputValue(), "三张合成照片");
  await page.unroute("**/api/entries");
  const start = performance.now();
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/api/entries") && r.request().method() === "POST",
  );
  await click("发布");
  assert((await response).ok());
  const confirmed = performance.now();
  const article = page.locator("article").filter({ hasText: "三张合成照片" });
  const images = article.locator("img");
  await images.nth(2).waitFor({ timeout: 18000 });
  console.log(
    "Synthetic 3-photo loopback click to confirmation / DOM (ms)",
    Math.round(confirmed - start),
    Math.round(performance.now() - start),
  );
  const result = await images.evaluateAll(async (icons) =>
    Promise.all(
      icons.map(async (icon) => {
        const img = new Image();
        img.src = icon.src.split("?")[0] + "?size=view";
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return [img.naturalWidth, img.naturalHeight, r, g, b];
      }),
    ),
  );
  assert.deepEqual(
    result.map((p) => p.slice(0, 2)),
    [
      [1600, 1600],
      [1600, 1600],
      [2560, 1920],
    ],
  );
  assert(
    result[0][2] > result[0][4] &&
      result[1][4] > result[1][2] &&
      result[2][2] > result[2][3],
  );
  await article.getByLabel("预览照片 3").click();
  await page.locator(".yarl__slide_current img").first().waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector(".yarl__slide_current img")?.naturalWidth === 2560,
  );
  await page.keyboard.press("Escape");
  await page.locator(".yarl__container").waitFor({ state: "detached" });
  page.off("dialog", dismiss);
  assert.deepEqual(prompts, []);
  // Two otherwise identical JPEGs larger than the normal resize threshold.
  // Only the first has a synthetic gain-map marker (not an HDR display test).
  const base = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 3000;
      canvas.height = 2000;
      return canvas.toDataURL("image/jpeg").split(",")[1];
    }),
    "base64",
  );
  const camera = await readFile("tests/fixtures/camera.heic");
  const tiff = camera.subarray(camera.indexOf(Buffer.from("MM\0*")));
  const app1 = (payload) => {
    const header = Buffer.from([255, 225, 0, 0]);
    header.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([header, payload]);
  };
  const exif = app1(Buffer.concat([Buffer.from("Exif\0\0"), tiff]));
  const marker = app1(
    Buffer.from('http://ns.adobe.com/xap/1.0/\0<x hdrgm:Version="1.0"/>'),
  );
  const gain = Buffer.concat([
    base.subarray(0, 2),
    marker,
    exif,
    base.subarray(2),
  ]);
  const plain = Buffer.concat([base.subarray(0, 2), exif, base.subarray(2)]);
  await file.setInputFiles(
    [gain, plain].map((buffer, i) => ({
      buffer,
      name: i + ".jpg",
      mimeType: "image/jpeg",
    })),
  );
  await page.getByLabel("记录内容").fill("合成增益图标记");
  await click("发布");
  const pair = page
    .locator("article")
    .filter({ hasText: "合成增益图标记" })
    .locator("img");
  await pair.nth(1).waitFor();
  const get = async (index) =>
    (
      await page.request.get(
        (await pair.nth(index).evaluate((img) => img.src)).split("?")[0],
      )
    ).body();
  assert.deepEqual(await get(0), gain);
  const compressed = await get(1);
  assert(!compressed.equals(plain));
  const tags = await exifr.parse(compressed, { reviveValues: false });
  assert.equal(tags.DateTimeOriginal, "2022:06:18 09:17:03");
  assert.equal(tags.SubSecTimeOriginal, "123");
  assert.equal(tags.OffsetTimeOriginal, "+08:00");
  assert(Math.abs(tags.latitude + 31.2501388889) < 1e-7);
  assert.equal(tags.longitude, -121.5);
  assert(!compressed.includes("synthetic-secret"));
  const path = join(root, "phone.zip");
  await download(page, path);
  const original = execFileSync("python3", [
    "-c",
    `
import sys,zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
 name,=[n for n in z.namelist() if n.endswith(".heic")]
 assert z.read(name+".jpg").startswith(bytes([255,216]))
 z.extractall(sys.argv[2])
 sys.stdout.buffer.write(z.read(name))
`,
    path,
    join(root, "phone-reader"),
  ]);
  const offline = await page.context().browser().newPage();
  try {
    await offline.route("**/*", (route) => {
      const u = new URL(route.request().url());
      const name = decodeURIComponent(u.pathname.slice(1));
      if (
        u.origin !== "https://offline.invalid" ||
        (name !== "打开片刻.html" &&
          !/^attachments\/[a-zA-Z0-9_-]+\/original\.(jpg|heic|heic\.jpg|png|wav)$/.test(
            name,
          ))
      )
        return route.abort();
      return route.fulfill({ path: join(root, "phone-reader", name) });
    });
    await offline.goto("https://offline.invalid/打开片刻.html");
    await offline.getByLabel("搜索").fill("三张合成照片");
    await offline.locator("article img").nth(2).click({ timeout: 5000 });
    await offline.waitForFunction(
      () => document.querySelector("dialog img")?.naturalWidth === 2560,
      null,
      { timeout: 6000 },
    );
  } finally {
    await offline.close();
  }
  assert.deepEqual(original, camera);
  execFileSync(
    "./bin/pianke",
    [
      "-import-zip",
      path,
      "-init-owner",
      "test-owner",

      "-data",
      join(root, "phone-restore"),
    ],
    { input: randomUUID() },
  );
  const dir = join(root, "phone-restore", "objects");
  const missing = new Set([gain, camera]);
  for (const name of await readdir(dir)) {
    const bytes = await readFile(join(dir, name));
    for (const expected of missing)
      if (expected.equals(bytes)) missing.delete(expected);
  }
  assert.equal(missing.size, 0);
  console.log(
    "PASS 1600 WebP + AVIF + 5712x4284 HEIF, no prompts, order, preview, HEIC and marked JPEG byte-identical after ZIP restore",
  );
}
