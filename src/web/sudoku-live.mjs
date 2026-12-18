import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { checkSudoku } from "./sudoku.mjs";

const remote = process.argv[2] === "--online";
if (
  remote
    ? process.env.DAMS_LIVE_E2E !== "approved"
    : process.argv[2] !== "--confirm-cost"
) {
  console.error(
    "请通过 bash scripts/check-e2e.sh --local --confirm-cost 授权本机调用。",
  );
  process.exit(3);
}
const entry = remote ? process.env.DAMS_PAGES_URL : "http://127.0.0.1:4173";
const api = remote ? process.env.DAMS_PUBLIC_API : "http://127.0.0.1:8080";
if (
  remote &&
  (!/^https:\/\//.test(entry) ||
    !/^https:\/\//.test(api) ||
    !/^[a-f0-9]{40}$/.test(process.env.RELEASE))
)
  throw Error("请核对线上验收目标");
const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const count = { generations: 0, edits: 0, repair: 0 };
let browser, page;
let stage = "目标服务检查";
try {
  const response = await fetch(api + "/healthz", {
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  const health = await response.json();
  if (
    !response.ok ||
    health.fixture !== false ||
    health.release !== (remote ? process.env.RELEASE : "local") ||
    !health.editsEnabled
  )
    throw Error("请先按真实模式启动目标服务并打开改版。");

  stage = "启动独立浏览器";
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_BIN || (existsSync(mac) ? mac : undefined),
  });
  page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 1536, height: 1000 },
  });
  page.setDefaultTimeout(15000);
  // 限定两次主动请求，真实模型只能通过指定 Go 服务访问。
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (![api, new URL(entry).origin].includes(url.origin))
      return route.abort();
    if (request.method() === "POST") {
      const action = url.pathname.split("/").at(-1);
      if (Object.hasOwn(count, action)) {
        count[action]++;
        if (count[action] > (action === "repair" ? 2 : 1)) return route.abort();
      }
    }
    return route.continue();
  });

  stage = "核对目标额度和改版开关";
  const quota = page.waitForResponse(
    (r) => r.url() === api + "/v1/quota" && r.request().method() === "GET",
  );
  await page.goto(entry);
  const balance = await (await quota).json();
  if (
    !balance.platformAvailable ||
    balance.available < 1 ||
    balance.roundLimit < 2
  )
    throw Error("平台未启用或可用额度不足两次。");

  stage = "数独创建、填数、改标题、采用、刷新与恢复";
  await checkSudoku(page, false);
  if (count.generations !== 1 || count.edits !== 1)
    throw Error("模型请求次数异常");
} catch (err) {
  if (page)
    await page
      .screenshot({ path: "logs/sudoku-failure-" + Date.now() + ".png" })
      .catch(() => {});
  const reason =
    err.name === "TimeoutError" ? "等待页面或模型结果超时" : err.message;
  console.error("FAIL: " + stage + " · " + reason.split("\n")[0]);
  process.exitCode = 1;
} finally {
  console.log("Model request counts", count);
  await browser?.close();
}
