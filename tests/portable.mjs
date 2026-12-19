import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  cp,
  writeFile,
  copyFile,
  mkdir,
  readlink,
  stat,
  readdir,
} from "node:fs/promises";
import assert from "node:assert/strict";
export async function download(page, path) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("个人设置");
  await click("数据");
  await page.getByText("数据库 · SQLite").waitFor();
  const event = page.waitForEvent("download", { timeout: 15000 });
  await click("导出片刻");
  await click("确认下载");
  const zip = await event;
  await zip.saveAs(path);
  await click("关闭设置");
}
export async function portable(browser, page, root, live, password) {
  const archive = join(root, "data.zip"),
    target = join(root, "rebuilt");
  const usage = await (
    await page.request.get(new URL("/api/storage", page.url()).href)
  ).json();
  assert.ok(usage.database > 0 && usage.updated > 0);
  await download(page, archive);
  if (process.env.PIANKE_SAMPLE)
    await copyFile(archive, process.env.PIANKE_SAMPLE);
  const run = (file, dest, opts = []) =>
    execFileSync(
      "./bin/pianke",
      [
        "-data",
        dest,
        "-init-owner",
        "test-owner",
        "-import-zip",
        file,
        ...opts,
      ],
      { input: password, stdio: "pipe" },
    );
  run(archive, target, ["-dry-run"]);
  await assert.rejects(stat(target));
  assert.throws(() => run(archive, live));
  execFileSync("python3", [
    "-c",
    `
from zipfile import ZipFile
from pathlib import Path
import sys,json
root=Path(sys.argv[1])
with ZipFile(root/'data.zip') as z:
    assert all(1<=f.date_time[1]<=12 and 1<=f.date_time[2]<=31 for f in z.infolist())
    z.extractall(root/'unpacked')
    stats=json.loads(sys.argv[2])
    assert json.loads(z.read("manifest.json"))["counts"]=={"memos":stats["entries"],"attachments":3}
    assert stats["exportFiles"] == len(z.infolist()) <= stats["exportFileLimit"]
    assert stats["exportMedia"] == stats["photos"] + stats["audio"] <= stats["exportMediaLimit"]
    assert stats["photos"]==sum(f.file_size for f in z.infolist() if f.filename.endswith(".png"))>0
    assert stats["audio"]==sum(f.file_size for f in z.infolist() if f.filename.endswith(".wav"))>0
    import hashlib
    for line in z.read("SHA256SUMS").decode().splitlines():
        checksum,filename=line.split("  ",1)
        assert hashlib.sha256(z.read(filename)).hexdigest()==checksum
    assert not any(x.endswith(('.db','.thumb')) for x in z.namelist())
    for kind in ['missing','tampered','traversal','extra']:
        with ZipFile(root/(kind+'.zip'),'w') as bad:
            for name in z.namelist():
                data=z.read(name)
                if name.endswith('.wav'):
                    if kind=='missing': continue
                    if kind=='tampered': data=data[:-1]+bytes([data[-1]^1])
                bad.writestr(name,data)
            if kind=='traversal': bad.writestr('../outside','x')
            if kind=='extra': bad.writestr('extra','x')
`,
    root,
    JSON.stringify(usage),
  ]);
  for (const name of ["missing", "tampered", "traversal", "extra"]) {
    assert.throws(() => run(join(root, name + ".zip"), target));
    await assert.rejects(stat(target));
  }
  run(archive, target);
  const reader = await browser.newPage({ offline: true });
  reader.setDefaultTimeout(5000);
  const network = [],
    errors = [];
  reader.on("request", (r) => {
    if (
      !r.url().startsWith("file:") &&
      !r.url().startsWith("https://offline.invalid/")
    )
      network.push(r.url());
  });
  reader.on("pageerror", (e) => errors.push(e.message));
  const local = join(root, "unpacked");
  try {
    await reader.goto(pathToFileURL(join(local, "打开片刻.html")).href);
    console.log("PASS direct file navigation");
  } catch (err) {
    if (!String(err).includes("ERR_BLOCKED_BY_ADMINISTRATOR")) throw err;
    console.warn(
      "SKIP direct file navigation by browser policy; testing offline via Playwright fixtures",
    );
    await reader.route("https://offline.invalid/**", (route) => {
      const name = decodeURIComponent(
        new URL(route.request().url()).pathname.slice(1),
      );
      if (
        name !== "打开片刻.html" &&
        !/^attachments\/[a-zA-Z0-9_-]+\/original\.(jpg|png|wav)$/.test(name)
      )
        return route.abort();
      return route.fulfill({ path: join(local, name) });
    });
    await reader.goto("https://offline.invalid/打开片刻.html");
  }
  const tab = (name) =>
    reader.getByRole("button", { name, exact: true }).click();
  await reader
    .locator("blockquote audio")
    .first()
    .evaluate(async (el) => {
      await el.play();
      el.pause();
    });
  await reader.getByLabel("搜索").fill("离线样本");
  assert.equal(await reader.locator("article").count(), 1);
  await tab("相册");
  await reader.locator("main img").first().click();
  await tab("下一张");
  await reader.waitForFunction(
    () => document.querySelector("dialog img").naturalWidth === 320,
  );
  await tab("关闭");
  await tab("足迹");
  await reader.locator("canvas").waitFor();
  await tab("日历");
  await reader.getByLabel("选择日期").fill("2001-01-01");
  await reader.getByText("没有找到记录。").waitFor();
  await tab("归档");
  await reader.locator("article audio").waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(network, []);
  await reader.close();
  const backups = join(root, "daily");
  await mkdir(backups);
  const online = () =>
    execFileSync("bash", ["deploy/backup.sh", live, backups], {
      env: { ...process.env, RESTIC_REPOSITORY: "" },
    });
  online();
  const first = join(backups, await readlink(join(backups, "latest")));
  const obj = (await readdir(join(first, "objects")))[0];
  const ino = async (base) => (await stat(join(base, "objects", obj))).ino;
  assert.notEqual(await ino(first), await ino(live));
  await new Promise((resolve) => setTimeout(resolve, 1050));
  online();
  const second = join(backups, await readlink(join(backups, "latest")));
  assert.notEqual(first, second);
  assert.equal(await ino(second), await ino(first));
  execFileSync("python3", [
    "deploy/snapshot.py",
    "restore",
    second,
    join(root, "recovery"),
  ]);
  // Corrupt only a private copy. The two real snapshots share hard links.
  const damaged = join(root, "damaged-copy");
  await cp(second, damaged, { recursive: true });
  for (const [index, relative] of [
    join("objects", obj),
    "pianke.db",
  ].entries()) {
    const dest = join(root, "rejected-" + index);
    const file = join(damaged, relative);
    await writeFile(file, "bad");
    assert.throws(
      () =>
        execFileSync(
          "python3",
          ["deploy/snapshot.py", "restore", damaged, dest],
          { stdio: "pipe" },
        ),
      index === 0 ? /object verification failed/ : /snapshot database changed/,
    );
    await assert.rejects(stat(dest), { code: "ENOENT" });
    await copyFile(join(second, relative), file);
  }
  console.log(
    "PASS damaged snapshot media and database leave no recovery volume",
  );
  return target;
}
export function compare(root) {
  execFileSync("python3", [
    "-c",
    `
from zipfile import ZipFile
import sys,json
with ZipFile(sys.argv[1]) as a, ZipFile(sys.argv[2]) as b:
    assert set(a.namelist())==set(b.namelist())
    for name in a.namelist():
        if name not in ('manifest.json','SHA256SUMS'):
            assert a.read(name)==b.read(name), name
    x,y=[json.loads(z.read('manifest.json')) for z in (a,b)]
    del x['exportTime'],y['exportTime']
    assert x==y
`,
    join(root, "data.zip"),
    join(root, "again.zip"),
  ]);
  console.log(
    "PASS offline reader, ZIP round trip, damaged archive rejection and online incremental snapshots",
  );
}
