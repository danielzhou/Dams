import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
const child = spawn(
  process.env.DAMS_TEST_BINARY,
  ["-test.run=^TestLocalStudio$", "-test.v"],
  {
    cwd: "..",
    env: { ...process.env, DAMS_FIXTURE: "local-only", DAMS_BROWSER_TEST: "1" },
  },
);
let browser;
const out = process.env.DAMS_EVIDENCE;
let page;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("fixture not ready")), 12000);
    child.stdout.on("data", (data) => {
      if (String(data).includes("fixture_test.go:"))
        console.log(String(data).slice(0, 250));
      if (String(data).includes("LOCAL_FIXTURE_READY")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("exit", () => {
      clearTimeout(timer);
      reject(Error("fixture exited"));
    });
    child.stderr.on("data", () => {});
  });
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  browser = await chromium.launch({
    executablePath:
      process.env.CHROME_BIN || (existsSync(mac) ? mac : undefined),
    headless: true,
  });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(6500);

  const mode = process.argv[2];
  if (mode) {
    const {
      checkVersions,
      checkEditFailures,
      checkReplacement,
      checkProjects,
    } = await import("./version-browser.mjs");
    const checks = {
      "--board-background": async () => {
        const { checkBoardBackground } = await import("./board-browser.mjs");
        await checkBoardBackground(page, out);
      },
      "--sudoku": async () => {
        const { checkSudoku } = await import("./sudoku.mjs");
        await page.goto("http://127.0.0.1:14173/");
        await checkSudoku(page, true);
      },
      "--projects": () => checkProjects(page, out),
      "--versions": () => checkVersions(browser, page, out),
      "--edit-failures": () => checkEditFailures(page),
      "--replacement": () => checkReplacement(page),
      "--acceptance-journey": async () => {
        const { checkEditAcceptance } =
          await import("./acceptance-journey.mjs");
        await page.goto("http://127.0.0.1:14173/");
        await page
          .getByRole("button", { name: "俱乐部网站", exact: true })
          .click();
        await page
          .getByRole("button", { name: "开始创建", exact: true })
          .click();
        await checkEditAcceptance(page);
      },
    };
    assert.ok(checks[mode], "unknown browser test mode");
    await checks[mode]();
  } else {
    let generated = 0,
      repair = 0;
    page.on("request", (r) => {
      if (r.method() === "POST") {
        if (r.url().endsWith("/generations")) generated++;
        if (r.url().endsWith("/repair")) repair++;
      }
    });
    const click = async (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const frame = page.frameLocator("iframe");
    const input = page.getByRole("textbox");
    const text = (s) => page.getByText(s, { exact: false }).first().waitFor();
    const ready = () => text("已保存在此浏览器");
    const home = () => click("返回首页");
    await page.goto("http://127.0.0.1:14173/");
    await text("项目 0 / 3");
    await page.screenshot({ path: out + "/home.png" });
    await click("俱乐部网站");
    await click("开始创建");
    await ready();
    await frame.getByText("周日", { exact: true }).click();
    assert.equal(await frame.locator("section button").count(), 1);
    await frame.getByText("自由组局").click();
    await frame.getByText("返回").click();
    assert.equal(await frame.locator("section button").count(), 1);
    await frame.getByText("全部").click();
    assert.equal(await frame.locator("section button").count(), 2);
    await page.screenshot({ path: out + "/work.png" });
    await click("源码");
    assert.match(await page.locator("pre").innerText(), /双打训练/);
    await click("预览");
    assert.equal(
      await page.locator("iframe").getAttribute("sandbox"),
      "allow-scripts",
    );
    const isolated = await page.frames()[1].evaluate(async () => {
      let navigated = false;
      try {
        window.top.location.hash = "fixture-test";
        navigated = true;
      } catch {}
      let readHost = false,
        readStorage = false,
        network = false;
      try {
        readHost = !!parent.document.body;
      } catch {}
      try {
        readStorage = !!localStorage.length;
      } catch {}
      try {
        await fetch("http://127.0.0.1:18080/healthz", { mode: "no-cors" });
        network = true;
      } catch {}
      return { readHost, readStorage, network, navigated };
    });
    assert.deepEqual(isolated, {
      readHost: false,
      readStorage: false,
      network: false,
      navigated: false,
    });
    await text("今日剩余 9");
    await page.reload();
    await page.getByText("继续上次项目", { exact: false }).first().click();
    await ready();
    assert.equal(generated, 1);
    await home();
    await click("任务看板");
    await click("开始创建");
    assert.equal(await page.getByRole("dialog").count(), 0);
    await ready();
    for (const name of ["订场地", "买球"]) {
      await frame.locator("input").fill(name);
      await frame.getByText("添加任务").click();
    }
    await frame.getByText(/订场地/).click();
    await frame.getByText(/订场地/).click();
    await frame.getByText("只看未完成").click();
    assert.equal(await frame.locator("article button").count(), 1);
    assert.match(await frame.locator("article").innerText(), /买球/);
    await text("今日剩余 9");
    await home();
    await input.fill("broken");
    await click("开始创建");
    await ready();
    await text("今日剩余 9");
    assert.equal(generated, 3);
    assert.equal(repair, 1);
    await home();
    await page.getByRole("button", { name: "DeepSeek Flash" }).click();
    await page.getByText("qwen-plus", { exact: false }).first().click();
    await click("阅读计划");
    await click("开始创建");
    await page
      .getByRole("combobox", { name: "要替换的项目" })
      .selectOption({ index: 1 });
    await click("确认创建");
    const pairing = await page.locator(".author code").innerText();
    const keyPage = await browser.newPage();
    await keyPage.goto("http://127.0.0.1:18081");
    await keyPage.locator("#code").fill(pairing);
    await keyPage.locator("#pair").click();
    await keyPage.locator("#workspace").fill("llm-fixture");
    assert.match(
      await keyPage.locator("#destination").innerText(),
      /^llm-fixture[.]cn-beijing/,
    );
    const marker = crypto.randomUUID();
    await keyPage.locator("#secret").fill(marker);
    await keyPage.locator("#invoke").click();
    await keyPage
      .getByText("已完成", { exact: false })
      .waitFor({ timeout: 5000 });
    assert.equal(await keyPage.locator("#secret").inputValue(), "");
    await ready();
    assert(!(await page.content()).includes(marker));
    assert(!(await keyPage.content()).includes(marker));
    const stored = await page.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open("dams.studio.v1");
        req.onsuccess = () => resolve(req.result);
      });
      const records = await new Promise((resolve) => {
        const req = db.transaction("studio").objectStore("studio").getAll();
        req.onsuccess = () => resolve(req.result);
      });
      db.close();
      return JSON.stringify([records, localStorage, sessionStorage]);
    });
    assert(!stored.includes(marker));
    assert(!stored.includes("阅读计划"));
    await frame.getByPlaceholder("总页数").fill("101");
    await frame.getByPlaceholder("每日页数").fill("20");
    await frame.getByText("计算天数").click();
    assert.equal(await frame.locator("output").innerText(), "6 天");
    await text("今日剩余 9");
    await home();
    // 用户在独立页取消，工作区必须结束轮询且不能自动改成平台出资。
    await click("阅读计划");
    await click("开始创建");
    await page
      .getByRole("combobox", { name: "要替换的项目" })
      .selectOption({ index: 1 });
    await click("确认创建");
    const cancelCode = await page.locator(".author code").innerText();
    await keyPage.reload();
    await keyPage.locator("#code").fill(cancelCode);
    await keyPage.locator("#pair").click();
    await keyPage.locator("#secret").fill(crypto.randomUUID());
    await keyPage.locator("#clear").click();
    await text("授权已失效");
    assert.equal(await keyPage.locator("#secret").inputValue(), "");
    assert.equal(generated, 3);
    assert.equal(repair, 1);
    await home();
    // 初次预览全透明且收到伪造的 window 消息，不能采用、扣个人次数或替换存档。
    const other = await browser.newPage();
    other.setDefaultTimeout(7000);
    await other.goto("http://127.0.0.1:14173/");
    await other.getByText("项目 0 / 3").waitFor();
    await other.getByRole("textbox").fill("invisible");
    await other.getByRole("button", { name: "开始创建" }).click();
    await other.evaluate(() => window.postMessage({ ready: true }, "*"));
    await other.getByText("页面未能启动", { exact: false }).waitFor();
    await other.getByRole("button", { name: "返回首页" }).click();
    await other.getByText("项目 0 / 3").waitFor();
    assert.equal(await other.locator(".recent").count(), 0);
    await other.close();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: out + "/mobile.png" });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    console.log(
      "PASS: club filters, details, source, reopen, board, repair, separate personal authorization, read calculator, revoke, hidden content, host navigation, mobile. Calls:",
      generated,
      "repairs:",
      repair,
    );
  }
} catch (e) {
  if (page) {
    await page.screenshot({ path: out + "/failure.png" });
    console.error("failure captured; check local evidence");
  }
  throw e;
} finally {
  if (browser) await browser.close();
  if (child.exitCode === null) {
    child.kill("SIGTERM");
    await once(child, "exit");
  }
}
