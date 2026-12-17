import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { checkEditAcceptance } from "./acceptance-journey.mjs";

if (process.env.DAMS_LOCAL_TEST_APPROVED !== "1") {
  console.error("请通过 bash scripts/deepseek.sh local test --confirm-cost 授权本机调用。");
  process.exit(3);
}
const entry = "http://127.0.0.1:4173";
const api = "http://127.0.0.1:8080";
const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let browser;
let stage = "本机服务检查";
try {
  const response = await fetch(api + "/healthz", {
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  const health = await response.json();
  if (
    !response.ok ||
    health.fixture !== false ||
    health.release !== "local" ||
    !health.editsEnabled
  )
    throw Error("请先按真实模式启动本机服务并打开改版。");

  stage = "启动独立浏览器";
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_BIN || (existsSync(mac) ? mac : undefined),
  });
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.setDefaultTimeout(15000);
  // 限定两次主动请求，真实模型只能通过本机 Go 服务访问。
  const count = { generations: 0, edits: 0, repair: 0 };
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (![api, entry].includes(url.origin)) return route.abort();
    if (request.method() === "POST") {
      const action = url.pathname.split("/").at(-1);
      if (Object.hasOwn(count, action)) {
        count[action]++;
        if (count[action] > (action === "repair" ? 2 : 1)) return route.abort();
      }
    }
    return route.continue();
  });

  stage = "核对本机额度和改版开关";
  const quota = page.waitForResponse(
    (r) => r.url() === api + "/v1/quota" && r.request().method() === "GET",
  );
  await page.goto(entry);
  const balance = await (await quota).json();
  if (!balance.platformAvailable || balance.available < 2)
    throw Error("平台未启用或可用额度不足两次。");

  stage = "生成俱乐部首版";
  const failure = page
    .getByRole("alert")
    .first()
    .waitFor({ timeout: 500000 })
    .then(() => {
      throw Error("工作区报告创建或改版失败。");
    });
  const run = async () => {
    await page.getByRole("button", { name: "俱乐部网站", exact: true }).click();
    await page.getByRole("button", { name: "开始创建", exact: true }).click();
    await page
      .getByText("已保存在此浏览器", { exact: false })
      .waitFor({ timeout: 225000 });
    console.log("PASS: 首版已启动并保存");
    stage = "添加周三晚场、采用 V2 并刷新重开";
    await checkEditAcceptance(page, { firstEditOnly: true });
    if (count.generations !== 1 || count.edits !== 1)
      throw Error("模型请求次数异常。");
    console.log(
      "PASS: V2 刷新重开仍有周三晚场，创建 1 次，改版 1 次，启动修复 " +
        count.repair +
        " 次",
    );
  };
  await Promise.race([failure, run()]);
} catch (err) {
  const reason =
    err.name === "TimeoutError" ? "等待页面或模型结果超时" : err.message;
  console.error("FAIL: " + stage + " · " + reason.split("\n")[0]);
  process.exitCode = 1;
} finally {
  await browser?.close();
}
