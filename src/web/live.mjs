import { chromium } from "playwright";
import assert from "node:assert/strict";
import { checkEditAcceptance } from "./acceptance-journey.mjs";
import { existsSync } from "node:fs";
assert.equal(process.env.DAMS_LIVE_E2E, "approved");
assert.match(process.env.DAMS_PAGES_URL ?? "", /^https:\/\//);
assert.match(process.env.DAMS_EXPECT_EDITS ?? "", /^[01]$/);
const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const expectEdits = process.env.DAMS_EXPECT_EDITS === "1";
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_BIN || (existsSync(mac) ? mac : undefined),
});
try {
  for (const [sample, operation] of [
    ["俱乐部网站", "周日"],
    ["任务看板", "添加"],
  ]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    let calls = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/v1/generations") && r.method() === "POST") calls++;
    });
    await page.goto(process.env.DAMS_PAGES_URL);
    await page.getByRole("button", { name: sample, exact: true }).click();
    await page.getByRole("button", { name: "开始创建" }).click();
    await page
      .getByText("已保存在此浏览器", { exact: false })
      .waitFor({ timeout: 230000 });
    assert.equal(await page.getByText("本地模拟").count(), 0);
    await page
      .frameLocator("iframe")
      .getByText(operation, { exact: false })
      .first()
      .waitFor({ timeout: 5000 });
    await page.reload();
    await page.getByText("继续上次项目", { exact: false }).first().click();
    await page
      .getByText("已保存在此浏览器", { exact: false })
      .waitFor({ timeout: 12000 });
    assert.equal(calls, 1);
    if (expectEdits && sample === "俱乐部网站") await checkEditAcceptance(page);
    await page.close();
    console.log(
      sample,
      "online generation + reopen passed; manual functional acceptance still required",
    );
  }
} finally {
  await browser.close();
}
