import assert from "node:assert/strict";

// 由真实提示产生的网格可能用输入框、表格或数字键盘。
async function readBoard(frame) {
  const board = await frame.locator("body").evaluate((body) => {
    // 对没有类名、混用固定格与输入框的网格按兄弟节点识别。
    const grids = [...body.querySelectorAll("*")].filter((n) =>
      [16, 36, 81].includes(n.childElementCount),
    );
    function childSelector(grid) {
      const path = [];
      for (let el = grid; el !== body; el = el.parentElement)
        path.unshift(
          ":nth-child(" +
            ([...el.parentElement.children].indexOf(el) + 1) +
            ")",
        );
      return ["body", ...path, "*"].join(" > ");
    }
    for (const selector of [
      ".cell",
      ".sudoku-cell",
      "td",
      "[role=gridcell]",
      "[data-row]",
      "[data-index]",
      ...grids.map(childSelector),
      "input",
      "button",
    ]) {
      const cells = [...body.querySelectorAll(selector)];
      if (![16, 36, 81].includes(cells.length)) continue;
      const values = cells
        .map((n) =>
          String(
            n.matches("input")
              ? n.value
              : n.querySelector("input")?.value || n.textContent,
          ).trim(),
        )
        .map((v) => (/^[1-9]$/.test(v) ? Number(v) : 0));
      if (values.some(Boolean) && values.includes(0))
        return { selector, values };
    }
  });
  if (!board) {
    const counts = await frame
      .locator("body")
      .evaluate((body) =>
        ["input", "td", "button", "div", "canvas"].map((tag) => [
          tag,
          body.querySelectorAll(tag).length,
        ]),
      );
    console.log("Board element counts", counts);
    throw Error("没有找到包含已知数和空格的数独棋盘");
  }
  return board;
}

// 独立求解，避免恰好填错被作品拒绝。限制搜索次数以免异常题面卡住回归。
function firstMove(values) {
  const cells = values.slice(),
    size = Math.sqrt(cells.length);
  const rows = size === 6 ? 2 : Math.sqrt(size),
    cols = size / rows;
  const block = (i) =>
    Math.floor(i / size / rows) * rows + Math.floor((i % size) / cols);
  const related = (i, j) =>
    Math.floor(i / size) === Math.floor(j / size) ||
    i % size === j % size ||
    block(i) === block(j);
  const legal = (i, v) =>
    !cells.some((n, j) => j !== i && n === v && related(i, j));
  assert(
    cells.every((v, i) => !v || (v <= size && legal(i, v))),
    "已知数字冲突",
  );
  let remaining = 100000;
  function solve() {
    if (--remaining < 0) throw Error("求解超出回归上限");
    const i = cells.indexOf(0);
    if (i < 0) return true;
    for (let v = 1; v <= size; v++) {
      if (!legal(i, v)) continue;
      cells[i] = v;
      if (solve()) return true;
      cells[i] = 0;
    }
    return false;
  }
  assert(solve(), "数独无解");
  const index = values.indexOf(0);
  return { index, digit: cells[index] };
}

async function play(page, frame) {
  const { selector, values } = await readBoard(frame);
  const { index, digit } = firstMove(values);
  const cell = frame.locator(selector).nth(index);
  await cell.click();
  const key = frame.getByRole("button", { name: String(digit), exact: true });
  const input = await cell.evaluate(
    (n) => n.matches("input") || !!n.querySelector("input"),
  );
  if (input || !(await key.count())) await page.keyboard.press(String(digit));
  else await key.last().click();
  let current = await readBoard(frame);
  // Some generated boards require choosing a number before touching the cell.
  if (current.values[index] !== digit) {
    const pad = frame.getByText(String(digit), { exact: true });
    if (!input && !(await key.count()) && (await pad.count()))
      await pad.last().click();
    current = await readBoard(frame);
    if (current.values[index] !== digit) {
      await cell.click();
      current = await readBoard(frame);
    }
  }
  assert.equal(current.values[index], digit, "未能填入正确数字");
  assert(
    values.every((v, i) => !v || current.values[i] === v),
    "填数覆盖了已知数",
  );
  console.log(
    "PASS: sudoku cells, clues, move",
    values.length,
    values.filter(Boolean).length,
    index,
    digit,
  );
  return values;
}

export async function checkSudoku(page, fixture) {
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => btn(name).click();
  const frame = () => page.frameLocator("iframe:visible").last();
  const label = (text) =>
    page.locator(".version-label").filter({ hasText: text });
  const waitForModel = async (text) => {
    const error = page.getByRole("alert").first();
    await label(text)
      .or(error)
      .first()
      .waitFor({ timeout: fixture ? 12000 : 225000 });
    assert(await label(text).isVisible(), "生成失败，未显示 " + text);
  };
  const reopen = async (version) => {
    await page.reload();
    await page.locator(".recent").click();
    await label(version).waitFor();
  };
  const title = "晚间数独";
  const heading = () => frame().getByText(title, { exact: false }).first();
  if (fixture)
    await page.route("**/outcome", async (r) => {
      if (r.request().method() !== "POST") return r.continue();
      const response = await r.fetch();
      assert(response.ok());
      return r.abort();
    });
  await page
    .getByRole("textbox")
    .fill("给我写个简单的数独吧，最简单的demo我看下。");
  await click("开始创建");
  await waitForModel("当前 V1");
  const original = await play(page, frame());
  if (fixture) {
    await page.getByText(/无法确认是否扣次/).waitFor();
    await page.unroute("**/outcome");
    const quota = "**/v1/quota";
    let sent = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/edits") && r.method() === "POST") sent++;
    });
    await page.getByRole("textbox").fill("标题改成晚间数独");
    await click("修改");
    await page.route(quota, async (r) => {
      if (r.request().method() !== "GET") return r.continue();
      const response = await r.fetch();
      const data = await response.json();
      return r.fulfill({
        response,
        json: {
          ...data,
          projects: Object.fromEntries(
            Object.entries(data.projects).map(([k, v]) => [
              k,
              { ...v, available: 0 },
            ]),
          ),
        },
      });
    });
    await click("同意并发送");
    await page.getByText("今日剩余 0", { exact: false }).first().waitFor();
    await page.locator("button.primary:disabled").first().waitFor();
    assert.equal(sent, 0);
    await page.unroute(quota);
    await page.locator(".quota").click();
    await page.getByText("今日剩余 9", { exact: false }).first().waitFor();
  }
  await page
    .getByRole("textbox")
    .fill(
      "只把页面可见标题改为「晚间数独」，其他内容、数独题面和交互保持原样。",
    );
  await click("修改");
  await click("同意并发送");
  await waitForModel("候选 V2");
  await heading().waitFor();
  const endpoint = "**/v1/providers";
  if (fixture) {
    // 弹出候选后服务端关写，旧页面也必须在写入前发现。
    await page.route(endpoint, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), editsAvailable: false },
      });
    });
    await click("采用此版");
    await btn("当前只读，刷新状态").waitFor();
    assert(await btn("采用此版").isDisabled());
    await label("候选 V2").waitFor();
    await page.unroute(endpoint);
    await click("当前只读，刷新状态");
    await page.locator(".rev-actions button.primary:enabled").waitFor();
    // Delay the adoption read until a later quota refresh has already completed.
    let unblock, entered;
    const hold = new Promise((r) => (unblock = r)),
      started = new Promise((r) => (entered = r));
    await page.route(
      endpoint,
      async (r) => {
        if (r.request().method() !== "GET") return r.continue();
        entered();
        await hold;
        return r.continue();
      },
      { times: 1 },
    );
    await click("采用此版");
    let deadline;
    try {
      await Promise.race([
        started,
        new Promise((_, reject) => {
          deadline = setTimeout(
            () => reject(Error("未收到采用校验请求")),
            8000,
          );
        }),
      ]);
    } finally {
      clearTimeout(deadline);
    }
    const got = page.waitForResponse(
      (r) => r.url().endsWith("/providers") && r.request().method() === "GET",
    );
    await page.locator(".quota").click();
    await (await got).finished();
    unblock();
  } else await click("采用此版");
  await label("当前 V2").waitFor();
  await reopen("当前 V2");
  await heading().waitFor();
  if (fixture) {
    await page.locator(".quota").filter({ hasText: "8 / 10" }).waitFor();
    assert.equal(await page.locator(".rev-nav").getByText("上一版").count(), 0);
    await page.screenshot({
      path: process.env.DAMS_EVIDENCE + "/sudoku-versions.png",
    });
  }
  assert.deepEqual(await play(page, frame()), original, "改标题不得改变题面");
  if (fixture) {
    await page.route(endpoint, (r) => r.abort());
    await reopen("当前 V2");
    await btn("刷新状态").waitFor();
    assert.equal(await btn("修改").count(), 0);
    await page
      .getByRole("combobox", { name: "切换版本" })
      .selectOption("previous");
    await label("上一版 V1").waitFor();
    assert(await btn("恢复此版").isDisabled());
    await page.unroute(endpoint);
    await click("当前只读，刷新状态");
  } else {
    await page
      .getByRole("combobox", { name: "切换版本" })
      .selectOption("previous");
    await label("上一版 V1").waitFor();
  }
  await click("恢复此版");
  await click("确认恢复");
  await label("当前 V1").waitFor();
  await reopen("当前 V1");
  assert.deepEqual(
    (await readBoard(frame())).values,
    original,
    "恢复题面不一致",
  );
  assert.equal(await heading().count(), 0);
  console.log(
    "PASS: Sudoku create, rename, adopt V2, reopen, restore V1 and reopen",
  );
}
