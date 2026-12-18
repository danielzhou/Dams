import assert from "node:assert/strict";

// Reproduce a hidden tab without relying on headless Chrome's tab throttling.
export async function checkBoardBackground(page, out) {
  const receipts = [];
  let calls = 0,
    edits = 0;
  page.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/generations")) calls++;
    if (r.url().endsWith("/edits")) edits++;
    if (r.url().endsWith("/outcome")) receipts.push(r.postDataJSON().result);
  });
  await page.addInitScript(() => {
    if (window === top) return;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      window.addEventListener("resume-test-frame", () => raf(cb), {
        once: true,
      });
      return 1;
    };
    window.addEventListener(
      "resume-test-frame",
      () => {
        window.requestAnimationFrame = raf;
      },
      { once: true },
    );
  });
  await page.goto("http://127.0.0.1:14173/");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("任务看板");
  const hideOnResponse = async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await route.fulfill({ response });
  };
  await page.route("**/v1/generations", hideOnResponse);
  await click("开始创建");
  await page.getByText("正在打开预览", { exact: true }).waitFor();
  await page.waitForTimeout(5800);
  console.log("Hidden at 5.8s:", {
    receipts,
    calls,
    alerts: await page.getByRole("alert").count(),
  });
  assert.deepEqual(
    receipts,
    [],
    "A hidden preview must not be billed or rejected",
  );
  await page.evaluate(() => {
    delete document.hidden;
    delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const frame = page.frameLocator("iframe");
  await frame.locator("input").first().waitFor();
  await page
    .frames()
    .find((f) => f.parentFrame())
    ?.evaluate(() => window.dispatchEvent(new Event("resume-test-frame")));
  await page.locator(".version-label").filter({ hasText: "当前 V1" }).waitFor();
  await frame.locator("input").first().fill("订场地");
  await frame.getByText("添加任务").click();
  await frame.getByText("订场地").click();
  await frame.getByText("订场地").click();
  await frame.getByText("只看未完成").click();
  assert.equal(await frame.locator("article button").count(), 0);
  await page.locator(".quota").filter({ hasText: "9 / 10" }).waitFor();
  assert.equal(calls, 1);
  assert.deepEqual(receipts, ["mounted"]);
  await page.screenshot({ path: out + "/board-background.png" });
  await page.route("**/v1/edits", hideOnResponse);
  await page.getByRole("textbox").fill("修改风格为中国水墨画风格");
  await click("修改");
  await click("同意并发送");
  await page.getByText("正在打开候选预览", { exact: true }).waitFor();
  await page.waitForTimeout(100);
  // Cross the former wall deadline without changing the fixture server clock.
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 75000;
    try {
      delete document.hidden;
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      Date.now = now;
    }
  });
  await page
    .locator("iframe")
    .nth(1)
    .or(page.getByRole("alert"))
    .first()
    .waitFor({ state: "attached", timeout: 3000 });
  assert.deepEqual(receipts, ["mounted"], "Hidden edit must survive 75s");
  assert.equal(await page.getByRole("alert").count(), 0);
  const candidate = page.frameLocator("iframe").nth(1);
  await candidate.locator("body").waitFor({ state: "attached" });
  await page
    .frames()
    .filter((f) => f.parentFrame())[1]
    .evaluate(() => window.dispatchEvent(new Event("resume-test-frame")));
  await page.locator(".version-label").filter({ hasText: "候选 V2" }).waitFor();
  await page.locator(".quota").filter({ hasText: "8 / 10" }).waitFor();
  await click("采用此版");
  await page.locator(".version-label").filter({ hasText: "当前 V2" }).waitFor();
  assert.equal(edits, 1);
  assert.deepEqual(receipts, ["mounted", "mounted"]);
  console.log("PASS: board edit resumed after 75s, V2 adopted, 8/10 left");
  // Keep animation callbacks stopped in a new frame, this time in the foreground.
  await page.unroute("**/v1/generations");
  await click("返回首页");
  await click("任务看板");
  await click("开始创建");
  await page
    .getByRole("alert")
    .filter({ hasText: "预览启动超时" })
    .waitFor({ timeout: 8500 });
  await page.locator(".quota").filter({ hasText: "10 / 10" }).waitFor();
  await click("返回首页");
  await page.locator(".recent").waitFor();
  assert.equal(await page.locator(".recent").count(), 1);
  assert.deepEqual(receipts, ["mounted", "mounted", "failed"]);
  assert.equal(calls, 2);
  console.log("PASS: stalled visible frame times out, prior board preserved");
  console.log(
    "PASS: background board resumes once; add, change status, filter and charge one round",
  );
}
