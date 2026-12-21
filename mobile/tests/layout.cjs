// Run after npm run assets with Playwright available. Fake bridge, no device access.
const { chromium } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");
const fs = require("node:fs");
async function check() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    for (const locale of ["fr", "en", "es", "ru", "ja", "zh"]) {
      const page = await browser.newPage({
        locale,
        colorScheme: "dark",
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const failures = [];
      page.on("pageerror", (err) => failures.push(err.message));
      page.on("console", (msg) => {
        if (msg.type() === "error") failures.push(msg.text());
      });
      await page.addInitScript(() => {
        window.sent = [];
        window.Rikai = { post: (m) => window.sent.push(JSON.parse(m)) };
      });
      await page.route("https://rikai.localhost/**", (route) => {
        const file = path.join(
          __dirname,
          "../Resources",
          new URL(route.request().url()).pathname,
        );
        if (fs.existsSync(file)) return route.fulfill({ path: file });
        return route.fulfill({ status: 404 });
      });
      await page.goto("https://rikai.localhost/remote/index.html");
      await page.evaluate(() => document.fonts.ready);
      const screenshot = async (name) => {
        if (locale === "fr" && process.env.CAPTURES)
          await page.screenshot({
            path: path.join(process.env.CAPTURES, name + ".png"),
          });
      };
      await page.waitForTimeout(300);
      await screenshot("pair");
      await page.evaluate(() => {
        window.receive({
          event: "saved",
          host: "192.168.1.23",
          prefix: "test",
        });
        window.receive({
          event: "connected",
          version: 1,
          sid: "new",
          codec: "jpeg",
          rights: { view: true, mouse: true, keyboard: true, media: true },
          screens: [1, 2, 3].map((id) => ({
            id: String(id),
            width: 1920,
            height: 1080,
          })),
        });
      });
      await page.waitForTimeout(330);
      // Decode three test frames locally. Verify that tapping the second one routes
      // the point and both button edges in order, and that gutters are inert.
      await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        const ctx = canvas.getContext("2d");
        for (let i = 1; i <= 3; i++) {
          ctx.fillStyle = "#242427";
          ctx.fillRect(0, 0, 320, 180);
          ctx.fillStyle = "#ededf0";
          ctx.font = "20px sans-serif";
          ctx.fillText("Test " + i, 126, 96);
          window.receive({
            event: "frame",
            id: String(i),
            data: canvas.toDataURL("image/jpeg").split(",")[1],
          });
        }
      });
      await page.waitForFunction(
        () => document.querySelectorAll("#stage img[data-loaded]").length === 3,
      );
      const bounds = await page.locator("#stage img").nth(1).boundingBox();
      await page.touchscreen.tap(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      const edges = await page.evaluate(() =>
        window.sent
          .filter(
            (m) =>
              m.packet && ["point", "button"].includes(m.packet.command.op),
          )
          .map((m) => m.packet.command),
      );
      assert.equal(edges[0].id, "2");
      assert.ok(
        Math.abs(edges[0].u - 0.5) < 0.01 && Math.abs(edges[0].v - 0.5) < 0.01,
      );
      assert.deepEqual(
        edges.slice(1).map((c) => c.down),
        [true, false],
      );
      const area = await page.locator("#stage").boundingBox();
      await page.touchscreen.tap(area.x + 1, area.y + 1);
      assert.equal(
        await page.evaluate(
          () =>
            window.sent.filter((m) => m.packet?.command.op === "button").length,
        ),
        2,
      );
      await page.locator("#choose button").nth(2).tap();
      await page.waitForTimeout(330);
      const enlarged = await page.locator("#stage img").nth(1).boundingBox();
      assert.ok(enlarged.width >= bounds.width);
      await page.locator("#choose button").first().tap();
      await page.waitForTimeout(330);
      for (const [width, height] of [
        [390, 844],
        [320, 568],
        [844, 390],
        [568, 320],
      ]) {
        await page.setViewportSize({ width, height });
        for (const i of [0, 1, 2, 3]) {
          await page.locator("nav button").nth(i).click({ timeout: 2000 });
          await page.waitForTimeout(25);
          const issue = await page.evaluate(() => {
            const nav = document.querySelector("nav").getBoundingClientRect();
            const online = document
              .querySelector("#online")
              .getBoundingClientRect();
            return (
              nav.bottom > innerHeight + 1 ||
              nav.right > innerWidth + 1 ||
              online.bottom > innerHeight + 1 ||
              document.documentElement.scrollWidth > innerWidth + 1
            );
          });
          assert.equal(issue, false, [locale, width, height, i].join(" "));
          if (width === 390) await screenshot("tab" + i);
          if (i === 1) {
            await page.locator("#pad").tap({ timeout: 2000 });
            const commands = await page.evaluate(() =>
              window.sent
                .filter((m) => m.packet?.command.op === "button")
                .map((m) => m.packet.command.down),
            );
            assert.deepEqual(commands.slice(-2), [true, false]);
          }
        }
      }
      assert.deepEqual(failures, []);
      await page.close();
      console.log(locale, "4 viewports × 4 tabs");
    }
  } finally {
    await browser.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
