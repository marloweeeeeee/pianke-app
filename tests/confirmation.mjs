import assert from "node:assert/strict";

// A proxy can replace a response before or after the database commit.
export async function checkConfirmation(page, origin, photo) {
  const writer = page.locator(".writer");
  const edit = writer.locator("textarea");
  const publish = writer.getByRole("button", { name: "发布", exact: true });
  const body = "雨停了，门外有鸟鸣。";
  const stats = async () =>
    (await page.request.get(origin + "/api/storage")).json();
  const before = await stats();
  await edit.fill(body);
  const staged = page.waitForResponse((r) => r.url() === origin + "/api/stage");
  await writer.locator("input[type=file]").setInputFiles(photo);
  assert.equal((await staged).status(), 200);
  await page.evaluate(() => {
    const send = window.fetch;
    window.restoreFetch = () => {
      window.fetch = send;
    };
    window.sentIDs = [];
    window.fetch = async (url, options) => {
      if (url === "/api/entries" && options?.method === "POST") {
        window.sentIDs.push(JSON.parse(options.body.get("meta")).uid);
        switch (window.sentIDs.length) {
          case 1:
            return new Response("<html>maintenance</html>", {
              headers: { "Content-Type": "text/html" },
            });
          case 2:
            return Response.json({ uid: "wrong" });
          case 3:
            return new Response("{", {
              headers: { "Content-Type": "application/json" },
            });
          case 4: {
            const real = await send(url, options);
            window.committed = (await real.json()).uid;
            return new Response(null, { status: 502 });
          }
        }
      }
      return send(url, options);
    };
  });
  const sent = () => page.evaluate(() => window.sentIDs);
  for (const event of [
    { isComposing: true },
    { repeat: true },
    { keyCode: 229 },
  ]) {
    await edit.dispatchEvent("keydown", {
      key: "Enter",
      ctrlKey: true,
      ...event,
    });
  }
  assert.equal((await sent()).length, 0);
  for (let i = 0; i < 4; i++) {
    await publish.tap();
    await writer.getByText("未收到发布确认，请先核对动态。").waitFor();

    assert.equal(await edit.inputValue(), body);
    assert.equal(await writer.locator(".photo").count(), 1);
    assert.equal((await sent()).length, i + 1);
    assert.equal((await stats()).entries, before.entries + Number(i === 3));
  }
  // Manual retry after a lost acknowledgement. The consumed ticket expires,
  // then the local copy is checked against the same committed UID.
  await publish.tap();
  await page.waitForFunction(
    () => document.querySelector(".writer textarea")?.value === "",
  );
  const ids = await sent();
  await page.evaluate(() => window.restoreFetch());
  assert.equal(await page.evaluate(() => window.committed), ids[0]);
  assert.equal(ids.length, 6);
  assert(ids[0] && ids.every((id) => id === ids[0]));
  const after = await stats();
  assert.equal(after.entries, before.entries + 1);
  assert.equal(after.photos, before.photos + photo.buffer.length);
  await page
    .locator("article")
    .filter({ hasText: body })
    .locator("img")
    .waitFor();
  console.log(
    "PASS composition, repeat, invalid confirmations, lost acknowledgement and manual retry without duplicates",
  );
}
