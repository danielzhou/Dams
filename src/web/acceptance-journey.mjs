import assert from "node:assert/strict";

export async function checkEditAcceptance(
  page,
  { firstEditOnly = false } = {},
) {
  const calls = [];
  const observe = (request) => {
    if (request.method() === "POST" && request.url().endsWith("/v1/edits"))
      calls.push(request);
  };
  page.on("request", observe);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const waitLabel = (text) =>
    page.locator(".version-label").filter({ hasText: text }).waitFor();
  const view = () => page.frameLocator("iframe:visible").last();
  const change = async (instruction, candidate) => {
    await page.getByRole("textbox").fill(instruction);
    await click("修改");
    await click("同意并发送");
    await page
      .locator(".version-label")
      .filter({ hasText: candidate })
      .waitFor({ timeout: 220000 });
    await page.getByText("预览已扣 1 次", { exact: false }).waitFor();
  };
  const reopen = async (version) => {
    await page.reload();
    await page.locator(".recent").click();
    await waitLabel(version);
  };

  try {
    await waitLabel("当前 V1");
    await change(
      "增加一个叫周三晚场的活动，保留原有两个场次和可用的筛选。",
      "候选 V2",
    );
    await view().getByText("周三晚场", { exact: false }).first().waitFor();
    await click("采用此版");
    await waitLabel("当前 V2");
    await reopen("当前 V2");
    await view().getByText("周三晚场", { exact: false }).first().waitFor();
    assert.equal(calls.length, 1);
    if (firstEditOnly) {
      assert.equal(calls[0].postDataJSON().sourceApproved, true);
      return;
    }

    await change(
      "只改标题为「球友俱乐部」，保留周三晚场和其他内容。",
      "候选 V3",
    );
    await view()
      .getByRole("heading", { name: "球友俱乐部", exact: true })
      .waitFor();
    await view().getByText("周三晚场", { exact: false }).first().waitFor();
    await click("放弃候选");
    await click("确认放弃");
    await waitLabel("当前 V2");
    await click("上一版");
    await waitLabel("上一版 V1");
    await click("恢复此版");
    await click("确认恢复");
    await page.getByText("已恢复 V1", { exact: true }).waitFor();
    await reopen("当前 V1");

    assert.equal(calls.length, 2);
    const first = calls[0].postDataJSON();
    const second = calls[1].postDataJSON();
    assert(first.sourceApproved && second.sourceApproved);
    assert.notEqual(first.base.versionId, second.base.versionId);
    assert.notEqual(first.base.revision, second.base.revision);
    console.log(
      "PASS: acceptance journey edits, adopt, reopen, re-edit, discard and restore.",
    );
  } finally {
    page.off("request", observe);
  }
}
