import assert from "node:assert/strict";

const entry = "http://127.0.0.1:14173/";
function modelTimeout(route) {
  return route.fulfill({
    status: 504,
    json: { code: "MODEL_TIMEOUT" },
    headers: { "Access-Control-Allow-Origin": new URL(entry).origin },
  });
}

export async function checkVersions(browser, page, out) {
  const requests = [];
  const byok = [];
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => btn(name).click();
  const wait = (s) => page.getByText(s, { exact: false }).first().waitFor();
  const view = () => page.frameLocator("iframe:visible").last();
  const edit = async (instruction) => {
    await page.getByRole("textbox").fill(instruction);
    await click("修改");
    await wait("确认发送当前版源码");
  };
  const openAgain = async () => {
    await page.reload();
    await page.locator(".recent").click();
    await wait("已保存在此浏览器");
  };
  page.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.url().endsWith("/v1/edits")) requests.push(r.postDataJSON());
    if (r.url().endsWith("/key-intents/edits")) byok.push(r.postDataJSON());
  });
  await page.goto(entry);
  await wait("项目 0 / 3");
  await click("俱乐部网站");
  await click("开始创建");
  await wait("当前 V1");
  await edit("增加周三晚场，保留原有两个场次和配色");
  await page.screenshot({ path: out + "/edit-confirm.png" });
  await click("取消");
  assert.equal(requests.length, 0);
  await click("修改");
  await click("同意并发送");
  await wait("候选 V2");
  await wait("预览已扣 1 轮");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].messages.length, 1);
  assert.equal(requests[0].sourceApproved, true);
  assert.equal(await view().locator("section button").count(), 3);
  await view().getByText("周三", { exact: true }).click();
  await view().getByText("周三晚场", { exact: true }).click();
  await view().getByText("返回").click();
  await click("源码");
  assert.match(await page.locator("pre").innerText(), /周三晚场/);
  await click("预览");
  await click("对照当前版 V1");
  assert.equal(await view().locator("section button").count(), 2);
  await click("查看候选版 V2");
  await page.locator(".version-label").filter({ hasText: "候选 V2" }).waitFor();
  assert.equal(await view().locator("section button").count(), 1);
  await page.screenshot({ path: out + "/candidate.png" });
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "studio" && key === "current") {
        IDBObjectStore.prototype.put = put;
        // 模拟一次真实的 IndexedDB 异步写入错误，已有记录拒绝重复插入。
        return this.add(value, key);
      }
      return put.call(this, value, key);
    };
  });
  await click("采用此版");
  await wait("保存失败，原版未变");
  await click("对照当前版 V1");
  assert.equal(await view().locator("section button").count(), 2);
  await click("查看候选版 V2");
  await click("采用此版");
  await wait("已采用 V2");
  assert.equal(requests.length, 1);
  assert.equal(await page.locator("iframe").count(), 1);
  assert.equal(await view().locator("section button").count(), 1);
  await openAgain();
  await wait("当前 V2");
  assert.equal(await view().locator("section button").count(), 3);
  await edit("把背景换成白色");
  await click("同意并发送");
  await wait("候选 V3");
  await wait("今日剩余 7");
  assert.equal(requests.length, 2);
  await click("采用此版");
  await wait("已采用 V3");
  await page
    .getByRole("combobox", { name: "切换版本" })
    .selectOption("previous");
  await wait("上一版 V2");
  await click("恢复此版");
  await click("取消");
  await click("恢复此版");
  await click("确认恢复");
  await wait("已恢复 V2");
  await openAgain();
  await wait("当前 V2");
  assert.equal(requests.length, 2);
  assert.equal(await view().locator("section button").count(), 3);
  await view().getByText("周日", { exact: true }).click();
  await view().getByText("自由组局", { exact: true }).waitFor();
  await view().getByText("周三", { exact: true }).click();
  await view().getByText("周三晚场", { exact: true }).waitFor();
  await view().getByText("全部", { exact: true }).click();
  assert(!(await page.locator(".conversation").innerText()).includes("白色"));
  await page.screenshot({ path: out + "/restored.png" });
  await click("DeepSeek Flash");
  await page.getByText("qwen-plus", { exact: false }).first().click();
  await edit("只改标题");
  await click("同意并发送");
  const code = await page.locator(".author code").innerText();
  assert.equal(byok.length, 1);
  assert.equal(byok[0].base.versionId, requests[1].base.versionId);
  assert.notEqual(byok[0].base.revision, requests[1].base.revision);
  assert(!byok[0].base.css.includes("body{background:#fff}"));
  assert.deepEqual(byok[0].messages, [{ role: "user", text: "只改标题" }]);
  const keys = await browser.newPage();
  await keys.goto("http://127.0.0.1:18081");
  await keys.locator("#code").fill(code);
  await keys.locator("#pair").click();
  await keys.getByText(/改版 · 当前源码/).waitFor({ timeout: 3500 });
  await keys.locator("#secret").fill(crypto.randomUUID());
  await keys.locator("#invoke").click();
  await wait("候选 V4");
  await click("放弃候选");
  await click("确认放弃");
  await wait("当前 V2");
  await wait("今日剩余 7");
  assert.equal(await view().locator("section button").count(), 3);
  assert.equal(requests.length, 2);
  await keys.close();
  console.log(
    "PASS: consent, candidate comparison, failed IndexedDB write and save-only retry, reload, restore and isolated BYOK.",
  );
  const endpoint = "**/v1/providers";
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), editsAvailable: false },
    });
  });
  await page.goto(entry);
  await wait("项目 1 / 3");
  await page.locator(".recent").click();
  await wait("当前 V2");
  assert.equal(await btn("修改").count(), 0);
  await page
    .getByRole("combobox", { name: "切换版本" })
    .selectOption("previous");
  await wait("上一版 V3");
  assert.equal(await btn("恢复此版").isDisabled(), true);
  await click("关闭历史");
  await page.unroute(endpoint);
  await page.goto(entry);
  await page.locator(".recent").click();
  await wait("当前 V2");
  await page
    .getByRole("combobox", { name: "切换版本" })
    .selectOption("previous");
  await wait("上一版 V3");
  assert.equal(await btn("恢复此版").isEnabled(), true);
  assert.equal(requests.length, 2);
  console.log(
    "PASS: v2 read-only rollback and reopen with full client at the same browser origin.",
  );
}

export async function checkEditFailures(page) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const wait = (s) => page.getByText(s, { exact: false }).first().waitFor();
  const edit = async (text) => {
    await page.getByRole("textbox").fill(text);
    await click("修改");
    await click("同意并发送");
  };
  const edits = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/v1/edits")) edits.push(r);
  });
  await page.goto(entry);
  await click("阅读计划");
  await click("开始创建");
  await wait("当前 V1");
  await wait("今日剩余 9");
  let releaseEdit;
  const holdEdit = new Promise((resolve) => {
    releaseEdit = resolve;
  });
  await page.route("**/v1/edits", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await holdEdit;
    await modelTimeout(route);
  });
  await edit("timeout");
  await wait("正在生成候选版");
  try {
    assert.equal(
      await page.getByRole("button", { name: "修改", exact: true }).count(),
      0,
    );
    assert.equal(
      await page
        .getByRole("button", { name: "同意并发送", exact: true })
        .count(),
      0,
    );
  } finally {
    releaseEdit();
  }
  await wait("模型响应超时");
  assert.equal(edits.length, 1);
  assert.equal(await page.getByRole("textbox").inputValue(), "timeout");
  await wait("今日剩余 9");
  await page.unroute("**/v1/edits");

  const outcomes = [];
  await page.route("**/v1/generations/*/outcome", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const result = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
    outcomes.push({ path: route.request().url(), status: result.status() });
    await result.dispose();
    await route.abort();
  });
  await edit("改为蓝色");
  await wait("候选 V2");
  const bodyColor = () =>
    page
      .frameLocator("iframe:visible")
      .last()
      .locator("body")
      .evaluate((body) => getComputedStyle(body).backgroundColor);
  assert.equal(await bodyColor(), "rgb(216, 235, 255)");
  await wait("暂无法确认是否扣次");
  await wait("今日剩余 8");
  await page.locator('.quota[title*="已用 2 · 预占 0"]').waitFor();
  assert.equal(edits.length, 2);
  assert.notEqual(
    edits[0].headers()["idempotency-key"],
    edits[1].headers()["idempotency-key"],
  );
  assert.equal(outcomes.length, 2);
  assert.deepEqual(outcomes[0], outcomes[1]);
  assert.equal(outcomes[0].status, 200);
  await click("放弃候选");
  await click("确认放弃");
  await wait("当前 V1");
  assert.notEqual(await bodyColor(), "rgb(216, 235, 255)");
  await wait("今日剩余 8");
  const reading = page.frameLocator("iframe");
  await reading.getByPlaceholder("总页数").fill("96");
  await reading.getByPlaceholder("每日页数").fill("16");
  await reading.getByRole("button", { name: "计算天数" }).click();
  await reading.getByText("6 天", { exact: true }).waitFor();
  await page.unroute("**/v1/generations/*/outcome");
  await edit("只改标题");
  await wait("候选 V2");
  await wait("预览已扣 1 轮");
  assert.deepEqual(edits[1].postDataJSON().base, edits[2].postDataJSON().base);
  await page.reload();
  await wait("上次修改未应用");
  await page.locator(".recent").click();
  await wait("当前 V1");
  await wait("今日剩余 7");
  console.log(
    "PASS: single in-flight edit, model timeout and retry, two lost receipts charge once, discard and unsaved reload.",
  );
}

export async function checkReplacement(page) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const wait = (s) => page.getByText(s, { exact: false }).first().waitFor();
  await page.route("**/v1/quota", async (r) => {
    if (r.request().method() !== "GET") return r.continue();
    const response = await r.fetch();
    return r.fulfill({
      response,
      json: { ...(await response.json()), limit: 1 },
    });
  });
  await page.goto(entry);
  await click("俱乐部网站");
  await click("开始创建");
  await wait("当前 V1");
  await page.getByRole("textbox").fill("增加周三晚场");
  await click("修改");
  await click("同意并发送");
  await wait("候选 V2");
  await click("采用此版");
  await wait("已采用 V2");
  await wait("今日剩余 8");
  await click("返回首页");
  await click("任务看板");
  await click("开始创建");
  await click("取消");
  await page.locator(".recent").click();
  await wait("当前 V2");
  await click("返回首页");
  await page.getByRole("textbox").fill("timeout");
  await page.route("**/v1/generations", (route) =>
    route.request().method() === "POST"
      ? modelTimeout(route)
      : route.continue(),
  );
  await click("开始创建");
  await page
    .getByRole("combobox", { name: "要替换的项目" })
    .selectOption({ index: 1 });
  await click("确认创建");
  await wait("模型响应超时");
  await page.unroute("**/v1/generations");
  await click("返回首页");
  await page.locator(".recent").click();
  await wait("当前 V2");
  await click("返回首页");
  await click("任务看板");
  await click("开始创建");
  await page
    .getByRole("combobox", { name: "要替换的项目" })
    .selectOption({ index: 1 });
  await click("确认创建");
  await wait("当前 V1");
  await page
    .frameLocator("iframe")
    .getByRole("heading", { name: "任务看板" })
    .waitFor();
  assert.equal(
    await page.getByRole("combobox", { name: "切换版本" }).isDisabled(),
    true,
  );
  assert(
    !(await page.locator(".conversation").innerText()).includes("周三晚场"),
  );
  console.log(
    "PASS: replacement cancellation and failed generation preserve B history; successful creation starts a clean V1.",
  );
}

export async function checkProjects(page, out) {
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const cards = page.locator(".projects .recent");
  const quota = page.locator(".quota");
  const input = page.getByRole("textbox");
  const create = async (text) => {
    await input.fill(text);
    await click("开始创建");
    await page
      .locator(".version-label")
      .filter({ hasText: "当前 V1" })
      .waitFor();
    await quota.filter({ hasText: "9 / 10" }).waitFor();
    await click("返回首页");
  };
  const ids = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/generations"))
      ids.push(r.postDataJSON().projectId);
  });
  await page.goto(entry);
  await create("给我写个简单的数独吧，最简单的demo我看下。");
  await create("任务看板");
  await create("阅读计划");
  await page.reload();
  await quota.filter({ hasText: "项目 3 / 3" }).waitFor();
  assert.equal(await cards.count(), 3);
  assert.equal(new Set(ids).size, 3);
  await page.screenshot({ path: out + "/projects.png" });
  await input.fill("新的数独");
  await click("开始创建");
  await page.getByRole("dialog").waitFor();
  assert(await page.getByRole("button", { name: "确认创建" }).isDisabled());
  await click("取消");
  for (const name of ["简单数独", "任务看板", "阅读计划"]) {
    await cards.filter({ hasText: name }).click();
    await page.locator(".name").filter({ hasText: name }).waitFor();
    await quota.filter({ hasText: "9 / 10" }).waitFor();
    await click("返回首页");
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await cards.first().waitFor();
  await page.screenshot({ path: out + "/projects-mobile.png", fullPage: true });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.equal(ids.length, 3);
  console.log(
    "PASS: three projects persist, switch independently and fourth requires selection without a model call",
  );
}
