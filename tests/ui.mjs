import assert from "node:assert/strict";

export async function checkUI(page, click) {
  const fit = async (label) => {
    const overflow = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          "dialog[open],.preferences,.settingsContent,fieldset,.search,.calendar",
        ),
      ]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => e.tagName + "." + e.className),
    );
    assert.deepEqual(overflow, [], label + " " + page.viewportSize().width);
  };
  for (const width of [360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.locator(".masthead").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await fit("动态");
      const brand = await page.locator("header strong").boundingBox();
      const nav = await page.getByLabel("回看").boundingBox();
      assert.equal(nav.y >= brand.y + brand.height, width < 600);
      await click("个人设置");
      const bounds = () =>
        page.evaluate(() =>
          [
            "dialog.settings",
            ".settings h1",
            ".settings nav",
            ".settingsContent",
            ".settings .leave",
          ].map((selector) => {
            const { x, y, width, height } = document
              .querySelector(selector)
              .getBoundingClientRect();
            return [x, y, width, height];
          }),
        );
      await page.locator(".settingsContent").waitFor();
      const initial = await bounds();
      for (const tab of ["安全", "设备", "数据", "关于"]) {
        await click(tab);
        await page
          .locator(".preferences fieldset>h2")
          .filter({ hasText: tab })
          .waitFor();
        assert.equal(
          await page.locator(".settingsContent").evaluate((e) => e.scrollTop),
          0,
        );
        if (tab === "数据")
          await page.getByText("导入片刻", { exact: true }).click();
        await fit(tab);
        await page
          .locator(".settingsContent")
          .evaluate((e) => (e.scrollTop = e.scrollHeight));
        assert.deepEqual(
          await bounds(),
          initial,
          tab + " changed settings size",
        );
      }
      const scroll = await page
        .locator(".settingsContent")
        .evaluate((el) => el.scrollTop);
      await click("退出登录");
      await fit("退出确认");
      await page
        .getByRole("dialog", { name: "退出登录？" })
        .getByText("取消")
        .click();
      assert(
        await page
          .locator("body.settings-open dialog.settings[open]")
          .isVisible(),
      );
      assert.equal(
        await page.locator(".settingsContent").evaluate((el) => el.scrollTop),
        scroll,
      );
      await click("关闭设置");
      await click("搜索");
      await page.getByText("筛选条件").click();
      await fit("搜索");
      await click("开始日期");
      await fit("搜索日期");
      if (
        process.env.PIANKE_SCREENSHOT &&
        width === 390 &&
        colorScheme === "light"
      ) {
        await page.waitForTimeout(250);
        await page.screenshot({
          path: process.env.PIANKE_SCREENSHOT + ".date.png",
        });
      }
      await page.keyboard.press("Escape");
      await click("日历");
      await page.locator(".calendar").waitFor();
      await fit("日历");
      const centers = await page
        .locator(".calendarBar>button")
        .evaluateAll((nodes) =>
          nodes.map((n) => {
            const b = n.getBoundingClientRect();
            return b.y + b.height / 2;
          }),
        );
      assert.equal(centers.length, 4);
      assert.equal(new Set(centers).size, 1);

      await click("相册");
      await page.getByLabel("相册月份").waitFor();
      await fit("相册");
      assert.equal(await page.getByLabel("相册月份").innerText(), "全部照片");
      await click("相册月份");
      await fit("月份面板");
      await click("上一年");
      await page.keyboard.press("Escape");
      assert.equal(await page.getByLabel("相册月份").innerText(), "全部照片");
      await click("足迹");
      await page.locator(".map.leaflet-container").waitFor();
      await fit("足迹");
      await click("个人设置");
      await click("数据");
      await page.getByText("数据库 · SQLite").waitFor();
      const content = page.locator(".settingsContent");
      await content.evaluate((el) => (el.scrollTop = el.scrollHeight));
      const position = await content.evaluate((el) => el.scrollTop);
      if (
        process.env.PIANKE_SCREENSHOT &&
        width === 390 &&
        colorScheme === "light"
      )
        await page.screenshot({
          path: process.env.PIANKE_SCREENSHOT + ".data.png",
        });
      await click("归档");
      await page.getByText("还没有归档的记录。").waitFor();
      await fit("归档");
      await click("返回数据");
      assert.equal(await content.evaluate((el) => el.scrollTop), position);
      await click("关闭设置");
      const footprints = page.getByRole("button", {
        name: "足迹",
        exact: true,
      });
      assert.equal(await footprints.getAttribute("aria-current"), "page");
      await click("动态");
      await click("个人设置");
      await click("数据");
      await page.getByLabel("关闭设置").tap();
      assert.equal(await footprints.getAttribute("aria-current"), null);
      assert.equal(
        await footprints.evaluate((el) => getComputedStyle(el).backgroundColor),
        "rgba(0, 0, 0, 0)",
      );
      await footprints.focus();
      await page.keyboard.press("Tab");
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.activeElement).outlineStyle,
        ),
        "solid",
      );
      await click("动态");
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 390, height: 844 });
  await click("个人设置");
  await click("数据");
  await page.getByText("数据库 · SQLite").waitFor();
  for (const files of [160000, 200001]) {
    await page.route(
      "**/api/storage",
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({
          response,
          json: { ...(await response.json()), exportFiles: files },
        });
      },
      { times: 1 },
    );
    await click("刷新");
    const blocked = files > 200000;
    await page
      .getByRole("alert")
      .filter({ hasText: blocked ? "已超过单份 ZIP" : "即将达到单份 ZIP" })
      .waitFor();
    assert.equal(
      await page.getByRole("button", { name: "导出片刻" }).isDisabled(),
      blocked,
    );
    await fit("容量提示");
    if (!blocked && process.env.PIANKE_SCREENSHOT) {
      await page
        .getByRole("button", { name: "导出片刻" })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: process.env.PIANKE_SCREENSHOT + ".capacity.png",
      });
    }
  }
  await click("刷新");
  await page
    .getByRole("alert")
    .filter({ hasText: "已超过单份 ZIP" })
    .waitFor({ state: "hidden" });
  await click("关闭设置");
  console.log(
    "PASS journal navigation, four settings panels, filters, calendar, album, map and archive in light and dark at four widths",
  );
}
