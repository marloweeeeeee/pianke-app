import assert from "node:assert/strict";

// Observe the application output in parallel. Never create or resume a context here.
export async function checkPlayback(page) {
  const player = page.locator("article .player").first();
  const play = player.getByRole("button", { name: "播放录音" });
  const pause = player.getByRole("button", { name: "暂停录音" });
  const slider = player.getByRole("slider");
  for (let n = 0; n < 2; n++) {
    await page.reload();
    await play.waitFor();
    await page.evaluate(() => {
      const connect = AudioBufferSourceNode.prototype.connect;
      AudioBufferSourceNode.prototype.connect = function (dest, ...args) {
        const result = connect.call(this, dest, ...args);
        if (dest === this.context.destination) {
          const meter = this.context.createAnalyser();
          connect.call(this, meter);
          const values = new Float32Array(meter.fftSize);
          window.hasSignal = () => {
            meter.getFloatTimeDomainData(values);
            return values.some((v) => Math.abs(v) > 0.001);
          };
        }
        return result;
      };
    });
    const request = page.waitForRequest((r) => r.url().includes("/api/audio/"));
    await play.tap();
    assert.equal((await request).headers().range, undefined);
    await page.waitForFunction(() => window.hasSignal?.());
    await pause.waitFor();
    if (n === 0) {
      await play.waitFor({ timeout: 9000 });
      assert.equal(await slider.inputValue(), "0");
      await play.tap();
      await pause.waitFor();
      await page.waitForFunction(() => window.hasSignal?.());
    }
    await pause.tap();
    await slider.press("Home");
    await play.tap();
    await pause.waitFor();
    await page.waitForFunction(() => window.hasSignal?.());
    await pause.tap();
  }
  console.log(
    "PASS first-tap signal on two reloads, complete playback, replay and seek",
  );
  await page.reload();
  const pending = Promise.withResolvers();
  const block = async (route) => {
    pending.resolve();
  };
  await page.route("**/api/audio/*", block);
  const aborted = page.waitForEvent("requestfailed", (r) =>
    r.url().includes("/api/audio/"),
  );
  try {
    await play.tap();
    await pending.promise;
    await player.getByRole("button", { name: "取消加载录音" }).tap();
    await aborted;
    await play.waitFor();
    assert.equal(await slider.inputValue(), "0");
  } finally {
    await page.unroute("**/api/audio/*", block);
  }
  await play.tap();
  await pause.waitFor();
  await pause.tap();
  console.log("PASS cancel first load and play again");
  // Exercise native fallback by rejecting the first decode on a fresh page.
  await page.reload();
  await play.waitFor();
  await page.evaluate(() => {
    AudioContext.prototype.decodeAudioData = async () => {
      throw Error("unsupported");
    };
  });
  await play.tap();
  await player.getByRole("button", { name: "重试播放" }).tap();
  const audio = player.locator("audio");
  await pause.waitFor();
  // Simulate a clock running beyond the clip without a native ended event.
  await audio.evaluate((el) => {
    Object.defineProperty(el, "currentTime", {
      configurable: true,
      value: el.duration + 4,
    });
    el.dispatchEvent(new Event("timeupdate"));
    delete el.currentTime;
    if (!el.paused) throw Error("clock exceeded duration without stopping");
  });
  await play.waitFor();
  assert.equal(await slider.inputValue(), "0");
  assert(await audio.evaluate((el) => el.paused));
  await play.tap();
  await pause.waitFor();
  await audio.evaluate((el) => {
    el.dispatchEvent(new Event("ended"));
    if (!el.paused) throw Error("ended did not stop");
  });
  await play.waitFor();
  assert.equal(await slider.inputValue(), "0");
  console.log("PASS native fallback, overrun and ended without pause");
  await page.reload();
  await play.waitFor();
}
