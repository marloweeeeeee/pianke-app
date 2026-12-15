// Synthetic mobile picker cases. Use only after the existing journal checks.
import assert from "node:assert/strict";
export async function checkPhotos(page, photos) {
  const file = page.locator(".tools input[type=file]");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const alert = page.getByRole("alert");
  await file.setInputFiles(Array(10).fill(photos[0]));
  await alert.filter({ hasText: /最多发 9 张/ }).waitFor();
  await file.setInputFiles([
    { ...photos[0], mimeType: "application/octet-stream" },
    {
      name: "not-a-photo.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("bad"),
    },
  ]);
  await alert.filter({ hasText: /第 2 张无法读取/ }).waitFor();
  await click("移除照片 1");
  await file.setInputFiles([
    {
      name: "vector.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><circle cx="60" cy="60" r="50" fill="red"/></svg>',
      ),
    },
    {
      name: "drawing.gif",
      mimeType: "image/gif",
      buffer: Buffer.from(
        "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
        "base64",
      ),
    },
  ]);
  await page.getByText(/2 张将发布为静态副本/).waitFor();
  await click("移除照片 2");
  await click("移除照片 1");
  const result = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 5712;
    canvas.height = 4284;
    const ctx = canvas.getContext("2d");
    const row = ctx.createImageData(canvas.width, 1);
    let seed = 42;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const v = 40 + (140 * x) / canvas.width + (seed >>> 27);
        row.data.set([v, v + 20, v - 20, 255], x * 4);
      }
      ctx.putImageData(row, 0, y);
    }
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg"),
    );
    const big = new File([blob], "mobile.jpg", { type: "image/jpeg" });
    canvas.width = 8064;
    canvas.height = 6048;
    const large = new File(
      [await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg"))],
      "48mp.jpg",
      { type: "image/jpeg" },
    );
    canvas.width = canvas.height = 64;
    const small = new File(
      [await new Promise((resolve) => canvas.toBlob(resolve))],
      "fixture.png",
      { type: "image/png" },
    );
    const form = new FormData();
    form.append(
      "meta",
      JSON.stringify({ uid: crypto.randomUUID(), body: "must not publish" }),
    );
    const batch = new DataTransfer();
    for (let i = 1; i <= 8; i++) {
      const f = i === 8 ? big : small;
      form.append("photo", i === 8 ? large : f);
      batch.items.add(f);
    }
    const { csrf } = await (await fetch("/api/session")).json();
    const r = await fetch("/api/entries", {
      method: "POST",
      headers: { "X-CSRF": csrf },
      body: form,
    });
    const detail = await r.json();
    window.syntheticFiles = Array.from(batch.files);
    window.large = large;
    return { size: big.size, detail, status: r.status };
  });
  assert(result.size < 12 * 1024 * 1024);
  assert.deepEqual(result.detail, { photo: 8, reason: "pixels" });
  assert.equal(result.status, 400);
  const select = () =>
    file.evaluate((el) => {
      const batch = new DataTransfer();
      for (const f of window.syntheticFiles) batch.items.add(f);
      el.files = batch.files;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
  await file.evaluate((el) => {
    const entries = new DataTransfer();
    const large = new File(
      [window.syntheticFiles[0], new Uint8Array(8 * 1024 * 1024)],
      "large.png",
      { type: "image/png" },
    );
    for (let i = 0; i < 9; i++) entries.items.add(large);
    el.files = entries.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("fieldset:not([disabled]) .photo").nth(8).waitFor();
  await page.getByText(/张将发布为静态副本/).waitFor();
  for (let n = 9; n; n--) await click("移除照片 " + n);
  const dialogs = [];
  const unexpected = (d) => {
    dialogs.push(d.message());
    return d.dismiss();
  };
  page.on("dialog", unexpected);
  await file.evaluate((el) => {
    const batch = new DataTransfer();
    batch.items.add(window.large);
    el.files = batch.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.getByText(/1 张将发布为静态副本/).waitFor({ timeout: 20000 });
  await click("移除照片 1");
  await select();
  await page.locator("fieldset .photo").nth(7).waitFor();
  assert.equal(await page.getByText(/静态副本/).count(), 1);
  assert.deepEqual(dialogs, []);
  page.off("dialog", unexpected);
  await click("发布");
  await page.locator("article").first().locator("img").nth(7).waitFor();
  const entries = await page.evaluate(
    async () => (await (await fetch("/api/entries")).json()).entries,
  );
  assert(!entries.some((e) => e.body === "must not publish"));
  assert.equal(entries[0].photos.length, 8);
  const sizes = await page.evaluate(async (uid) => {
    const blob = await (await fetch("/api/photos/" + uid)).blob();
    const img = await createImageBitmap(blob);
    return [img.width, img.height, blob.size, window.syntheticFiles[7].size];
  }, entries[0].photos[7]);
  assert.deepEqual(sizes.slice(0, 2), [2560, 1920]);
  assert(sizes[2] < sizes[3]);
  console.log(
    "PASS 8 photos, 24 MP JPEG compression, 48 MP conversion and server protection",
    sizes,
  );
}
