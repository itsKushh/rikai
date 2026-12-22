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
            primary: id === 2,
            width: id === 2 ? 3840 : 1920,
            height: id === 2 ? 2160 : 1080,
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
      const openMenu = async () => {
        await page.locator("#menu").tap({ timeout: 2000 });
        await page.waitForTimeout(230);
      };
      const main = page.locator("#stage img").nth(1);
      const watch = () =>
        page.evaluate(() =>
          window.sent
            .map((m) => m.packet?.command)
            .filter((c) => c?.op === "watch")
            .at(-1),
        );
      assert.deepEqual((await watch()).ids, ["2"]);
      const full = await main.boundingBox();
      assert.equal(full.height, 844);
      assert.ok(Math.abs(full.width / full.height - 16 / 9) < 0.001);
      await screenshot("fill");
      const drag = async (x, y, dx, dy) => {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx, y + dy, { steps: 6 });
        await page.mouse.up();
      };
      await drag(195, 400, 110, 0);
      assert.ok(Math.abs((await main.boundingBox()).x - full.x - 110) < 1);
      const spin = page.locator("#rotate");
      const slide = async (dy) => {
        const r = await spin.boundingBox();
        await drag(r.x + 20, r.y + 20, 0, dy);
        assert.equal(await spin.getAttribute("aria-pressed"), "false");
      };
      await slide(720);
      assert.ok((await spin.boundingBox()).y > 740);
      await slide(-720);
      assert.ok((await spin.boundingBox()).y < 80);
      assert.equal(
        await page.evaluate(
          () =>
            window.sent.filter((m) =>
              ["point", "button"].includes(m.packet?.command.op),
            ).length,
        ),
        0,
      );
      assert.equal(
        await page.evaluate(
          () =>
            window.sent.filter((m) => m.packet?.command.op === "watch").length,
        ),
        1,
      );
      await openMenu();
      await screenshot("drawer");
      await page.locator("#dismiss").tap();
      await page.locator("#fit").tap();
      const fit = await main.boundingBox();
      assert.equal(fit.width, 390);
      await page.touchscreen.tap(22, 100);
      assert.ok(
        !(await page.evaluate(() =>
          window.sent.some((m) => m.packet?.command.op === "button"),
        )),
      );
      await page.locator("#rotate").tap();
      await page.waitForTimeout(300);
      const rotated = await main.boundingBox();
      assert.ok(Math.abs(rotated.width - 390) < 1);
      assert.ok(Math.abs(rotated.height / rotated.width - 16 / 9) < 0.001);
      await screenshot("landscape");
      await page.touchscreen.tap(
        rotated.x + rotated.width * 0.3,
        rotated.y + rotated.height * 0.25,
      );
      const target = await page.evaluate(() =>
        window.sent
          .map((m) => m.packet?.command)
          .find((c) => c?.op === "point"),
      );
      assert.ok(
        target.id === "2" &&
          Math.abs(target.u - 0.25) < 0.01 &&
          Math.abs(target.v - 0.7) < 0.01,
      );
      await page.evaluate(() => (window.sent = []));
      await openMenu();
      await screenshot("drawer-landscape");
      await page.locator("#dismiss").tap();
      await page.locator("#rotate").tap();
      await page.locator("#fit").tap();
      await openMenu();
      await page.locator("#choose button").first().tap();
      await page.waitForTimeout(330);
      assert.deepEqual((await watch()).ids, ["2", "1", "3"]);
      const bounds = await main.boundingBox();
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
      await openMenu();
      await page.locator("#choose button").nth(2).tap();
      await page.waitForTimeout(330);
      const enlarged = await page.locator("#stage img").nth(1).boundingBox();
      assert.ok(enlarged.width > bounds.width);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.waitForTimeout(330);
      assert.ok(await spin.isHidden());
      const wide = await main.boundingBox();
      assert.equal(wide.width, 844);
      assert.ok(wide.height >= 390);
      await screenshot("natural-landscape");
      await openMenu();
      assert.deepEqual(await main.boundingBox(), wide);
      await page.locator("#shade").tap({ position: { x: 30, y: 30 } });
      assert.ok(await page.locator("#drawer").isHidden());
      await openMenu();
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
          if (await page.locator("#menu").isVisible()) await openMenu();
          await page.locator("nav button").nth(i).click({ timeout: 2000 });
          await page.waitForTimeout(25);
          const issue = await page.evaluate(() => {
            const nav = document
              .querySelector(
                document.body.classList.contains("immersive")
                  ? "#tools"
                  : "nav",
              )
              .getBoundingClientRect();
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
      await page.locator("nav button").first().click();
      await page.evaluate(() => window.receive({ event: "background" }));
      assert.ok(await page.locator("header #status").isVisible());
      assert.ok(!(await page.locator("#tools").isVisible()));
      assert.equal(
        await page.evaluate(
          () => window.sent.filter((m) => m.action === "immersive").at(-1).on,
        ),
        false,
      );
      // A resumed session may have lost permission to view screens.
      await page.evaluate(() => {
        window.receive({ event: "resume" });
        window.receive({ event: "saved", host: "192.168.1.23", prefix: "test" });
        window.receive({
          event: "connected",
          version: 1,
          sid: "resumed",
          codec: "jpeg",
          rights: { view: false, mouse: true, keyboard: false, media: false },
          screens: [],
        });
      });
      assert.deepEqual((await watch()).ids, []);
      assert.ok(await page.locator("#pad").isVisible());
      assert.ok(await page.locator("#tools").isHidden());
      assert.ok(await page.locator("nav button").first().isDisabled());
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
