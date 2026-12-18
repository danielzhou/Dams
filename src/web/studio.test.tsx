// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { webcrypto } from "node:crypto";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { App } from "./App";
import { mount } from "./preview";
import {
  digest,
  save,
  restore,
  repairable,
  asSource,
  Client,
  errorText,
  type Artifact,
} from "./core";

vi.mock("./preview", () => ({ mount: vi.fn() }));
vi.stubGlobal("crypto", webcrypto);
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
const a: Artifact = {
  artifactId: "first",
  formatVersion: 1,
  html: "<main>hello</main>",
  css: "body{}",
  js: "",
  sha256: "",
  title: "球局",
  summary: "完成创建",
};
const q = {
  available: 2,
  projects: {},
  roundLimit: 10,
  limit: 3,
  resetAt: "",
  used: 1,
  reserved: 0,
  platformAvailable: true,
};
const request = vi.fn(async (url: string, options: RequestInit) => {
  const path = url.split("/v1/")[1];
  let value: unknown = { credential: "local" };
  if (path === "sessions") value = { token: "short" };
  if (path === "quota" || path.endsWith("outcome")) value = q;
  if (path === "providers")
    value = { models: [], fixture: true, editsAvailable: true };
  if (path === "edits") {
    const data = JSON.parse(String(options.body));
    const result = {
      ...a,
      artifactId: crypto.randomUUID(),
      title: "新版",
      html: "<main>新版</main>",
    };
    result.sha256 = await digest(result);
    value = {
      kind: "artifact",
      requestId: (options.headers as Record<string, string>)["Idempotency-Key"],
      attempt: 0,
      artifact: result,
      projectId: data.projectId,
      baseRevision: data.base.revision,
      baseVersionId: data.base.versionId,
    };
  }
  if (path === "generations" || path.endsWith("repair")) {
    const input = JSON.parse(String(options.body));
    const text = input.messages?.at(-1)?.text;
    if (text === "问") value = { kind: "clarify", question: "用途？" };
    else if (text === "错")
      return Response.json({ code: "MODEL_TIMEOUT" }, { status: 504 });
    else
      value = {
        kind: "artifact",
        artifact: a,
        requestId: path.endsWith("repair")
          ? path.split("/")[1]
          : (options.headers as Record<string, string>)["Idempotency-Key"],
        attempt: path.endsWith("repair") ? 1 : 0,
      };
  }
  return Response.json(value);
});
const pause = () => new Promise((r) => setTimeout(r, 25));
async function click(text: string) {
  const button = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(text),
  );
  expect(button, text).toBeDefined();
  await act(async () => {
    button!.click();
    await pause();
  });
}
async function type(value: string) {
  const el = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
let root: ReturnType<typeof createRoot>;
async function render() {
  await act(async () => {
    root.render(<App />);
  });
  await act(pause);
}
beforeEach(async () => {
  vi.stubGlobal("fetch", request);
  a.sha256 = await digest(a);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
  vi.mocked(mount)
    .mockReset()
    .mockImplementation(async (host) => {
      host.replaceChildren(document.createElement("iframe"));
      return null;
    });
  await new Promise<void>((done) => {
    indexedDB.deleteDatabase("dams.studio.v1").onsuccess = () => done();
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
});
describe("工作区", () => {
  it("平台额度为零时不能提交新数独", async () => {
    const previous = q.available;
    q.available = 0;
    try {
      await render();
      await type("给我写个简单的数独吧，最简单的demo我看下。");
      expect(
        document.querySelector<HTMLButtonElement>(".composer .primary")!
          .disabled,
      ).toBe(true);
    } finally {
      q.available = previous;
    }
  });
  it("平台未启用时数独描述不能发出，恢复服务后同一页面解锁", async () => {
    q.platformAvailable = false;
    try {
      await render();
      await type("给我写个简单的数独吧，最简单的demo我看下。");
      const start = () =>
        document.querySelector<HTMLButtonElement>(".composer .primary")!;
      expect(start().disabled).toBe(true);
      q.platformAvailable = true;
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
      await act(pause);
      expect(start().disabled).toBe(false);
    } finally {
      q.platformAvailable = true;
    }
  });
  it("用修改后的示例创建，切换源码，重开且保留首版", async () => {
    await render();
    await click("俱乐部网站");
    expect(document.querySelector("textarea")!.value).toContain("周末");
    await type("网站");
    await click("开始创建");
    await act(pause);
    expect(document.body.textContent).toContain("已保存在此浏览器");
    await click("源码");
    expect(document.querySelector("pre")?.textContent).toContain("hello");
    await click("预览");
    await click("返回首页");
    await vi.waitFor(() =>
      expect(document.querySelector(".recent:enabled")).toBeTruthy(),
    );
    await click("继续上次项目");
    expect(mount).toHaveBeenCalledTimes(2);
    await click("创建其他作品");
    await click("作品集");
    await click("开始创建");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(pause);
    expect(mount).toHaveBeenCalledTimes(3);
  });
  it("补充需求、超时后保留输入", async () => {
    await render();
    await click("DeepSeek Flash");
    expect(document.body.textContent).toContain("暂未开放");
    await click("平台 DeepSeek");
    await type("问");
    await click("开始创建");
    expect(document.body.textContent).toContain("用途？");
    await type("错");
    await click("发送");
    expect(document.body.textContent).toContain("超时");
    expect(document.querySelector("textarea")!.value).toBe("错");
  });
  it("只修复一次，二次失败不保存", async () => {
    vi.mocked(mount).mockResolvedValue({
      category: "TypeError",
      line: 3,
      column: 2,
    });
    await render();
    await type("test");
    await click("开始创建");
    expect(mount).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain("未能启动");
    expect(await restore()).toBeUndefined();
  });
  it("无定位错误直接停止，并解释原因", async () => {
    vi.mocked(mount).mockResolvedValueOnce({
      category: "Timeout",
      line: 0,
      column: 0,
    });
    await render();
    await type("wait");
    await click("开始创建");
    expect(mount).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("预览启动超时");
    expect(await restore()).toBeUndefined();
  });
});
it("本地原子替换并校验摘要", async () => {
  const x = {
    revision: "one",
    projectId: "p",
    artifact: a,
    messages: [],
    savedAt: 10,
  };
  await save(x);
  expect(await restore()).toEqual(x);
  await expect(save({ ...x, revision: "two" })).rejects.toThrow(
    "STORE_CONFLICT",
  );
  await save({ ...x, artifact: { ...a, html: "changed" } }, "one");
  await expect(restore()).rejects.toThrow("INVALID_ARTIFACT");
  expect(asSource(a)).toContain(a.css);
});
it("API 明确过期时只续票一次", async () => {
  const c = new Client();
  await c.ensure();
  request.mockResolvedValueOnce(
    Response.json({ code: "SESSION_EXPIRED" }, { status: 401 }),
  );
  expect(await c.request("quota")).toEqual(q);
  request.mockResolvedValueOnce(
    Response.json({ code: "KEY_CONFLICT" }, { status: 409 }),
  );
  await expect(c.request("quota")).rejects.toThrow("KEY_CONFLICT");
  const stop = new AbortController();
  stop.abort();
  await expect(c.poll("id", stop.signal)).rejects.toThrow("CANCELLED");
});
it("过滤不可修复的错误，拒绝透传原始错误", () => {
  expect(repairable({ category: "TypeError", line: 1, column: 3 })).toBe(true);
  expect(repairable({ category: "SyntaxError", line: 0, column: 3 })).toBe(
    false,
  );
  expect(errorText(Error("secret"))).not.toContain("secret");
});

it("恢复失败后重新创建仍需确认，取消后原记录不变", async () => {
  const original = {
    revision: "before",
    projectId: "saved",
    artifact: a,
    messages: [{ role: "user" as const, text: "原作" }],
    savedAt: 1,
  };
  await save(original);
  vi.mocked(mount).mockResolvedValueOnce({
    category: "Empty",
    line: 0,
    column: 0,
  });
  q.limit = 1;
  await render();
  q.limit = 3;
  await click("继续上次项目");
  await type("新项目");
  const before = request.mock.calls.filter(([url]) =>
    url.endsWith("/generations"),
  ).length;
  await click("开始创建");
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await click("取消");
  expect(
    request.mock.calls.filter(([url]) => url.endsWith("/generations")).length,
  ).toBe(before);
  expect((await restore())?.revision).toBe("before");
});

it("按 Unicode 码点限制输入，非 BMP 字符不重复计数", async () => {
  await render();
  await type("🏸".repeat(4001));
  await click("开始创建");
  expect(document.body.textContent).toContain("描述过长");
  await type("🏸".repeat(4000));
  await click("开始创建");
  expect(mount).toHaveBeenCalledTimes(1);
});

async function openSaved() {
  await save({
    projectId: crypto.randomUUID(),
    revision: crypto.randomUUID(),
    messages: [{ role: "user", text: "原始描述" }],
    savedAt: 1,
    artifact: a,
  });
  await render();
  await click("继续上次项目");
}
async function tryEdit() {
  await type("改变背景");
  await click("修改");
  await click("同意并发送");
  await act(pause);
}
const editCount = () =>
  request.mock.calls.filter(([url]) => url.endsWith("/edits")).length;
it("拒绝授权不发送，试用和放弃均不覆盖当前版", async () => {
  await openSaved();
  const before = editCount();
  await type("改变背景");
  await click("修改");
  expect(document.body.textContent).toContain("确认发送当前版源码");
  await click("取消");
  expect(editCount()).toBe(before);
  await tryEdit();
  expect(document.body.textContent).toContain("候选 V2");
  expect((await restore())!.artifact.title).toBe("球局");
  await click("对照当前版");
  await click("查看候选版");
  await click("放弃候选");
  await click("确认放弃");
  expect((await restore())!.artifact.title).toBe("球局");
  expect(editCount()).toBe(before + 1);
});
it("采用后预览历史与恢复，恢复无需模型", async () => {
  await openSaved();
  const before = editCount();
  await tryEdit();
  await click("采用此版");
  expect((await restore())!.artifact.title).toBe("新版");
  const versions = document.querySelector<HTMLSelectElement>(".tools select")!;
  expect(versions.disabled).toBe(false);
  expect(document.querySelector(".rev-nav")?.textContent).not.toContain(
    "上一版",
  );
  async function switchVersion(value: string) {
    await act(async () => {
      versions.value = value;
      versions.dispatchEvent(new Event("change", { bubbles: true }));
      await pause();
    });
  }
  await switchVersion("previous");
  expect(document.querySelector(".version-label")?.textContent).toBe(
    "上一版 V1",
  );
  await switchVersion("current");
  expect(document.querySelector(".version-label")?.textContent).toBe("当前 V2");
  await switchVersion("previous");
  await click("恢复此版");
  await click("取消");
  expect((await restore())!.artifact.title).toBe("新版");
  await click("恢复此版");
  await click("确认恢复");
  expect((await restore())!.artifact.title).toBe("球局");
  expect(editCount()).toBe(before + 1);
});
it("试用后另一个标签已更新，采用不得覆盖", async () => {
  await openSaved();
  await tryEdit();
  const old = (await restore())!;
  await save({ ...old, revision: "new-tab" }, old.revision);
  await click("采用此版");
  expect(document.body.textContent).toContain("另一标签页");
  expect((await restore())!.revision).toBe("new-tab");
});
it("改版失败留在当前版，可以重试，重复失败不进入候选", async () => {
  await openSaved();
  vi.mocked(mount).mockResolvedValue({ category: "Empty", line: 0, column: 0 });
  await tryEdit();
  expect(document.body.textContent).toContain("未能启动");
  expect((await restore())!.artifact.title).toBe("球局");
});

it("预览回执已过期时不重发、不误报扣次，保留当前版供对照", async () => {
  await openSaved();
  const normal = request.getMockImplementation()!;
  let receipts = 0;
  request.mockImplementation(async (url, init) => {
    if (!url.endsWith("/outcome")) return normal(url, init);
    receipts++;
    return new Response(JSON.stringify({ code: "RESERVATION_EXPIRED" }), {
      status: 409,
    });
  });
  try {
    await tryEdit();
    expect(document.body.textContent).toContain("预占已到期，本轮未扣次");
    expect(receipts).toBe(1);
    expect((await restore())!.artifact.title).toBe("球局");
  } finally {
    request.mockImplementation(normal);
  }
});

it("编辑响应晚到时基准已更新，不挂载也不确认扣次", async () => {
  await openSaved();
  await type("旧标签修改");
  await click("修改");
  const old = (await restore())!;
  const before = request.mock.calls.filter(([url]) =>
    url.endsWith("/outcome"),
  ).length;
  const normal = request.getMockImplementation()!;
  request.mockImplementationOnce(async (url, init) => {
    const res = await normal(url, init);
    await save({ ...old, revision: "another-tab" }, old.revision);
    return res;
  });
  await click("同意并发送");
  expect(document.body.textContent).toContain("另一标签页");
  expect(mount).toHaveBeenCalledTimes(1);
  expect(
    request.mock.calls.filter(([url]) => url.endsWith("/outcome")).length,
  ).toBe(before);
  expect((await restore())!.revision).toBe("another-tab");
});

it("取消后重试并采用，先前延迟的成功响应无效", async () => {
  await openSaved();
  await type("先前的改动");
  await click("修改");
  const normal = request.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  request.mockImplementationOnce(async (url, init) => {
    const first = await normal(url, init);
    await gate;
    return first;
  });
  await click("同意并发送");
  await click("取消操作");
  await tryEdit();
  await click("采用此版");
  const current = await restore();
  expect(current?.messages.some((m) => m.text === "改变背景")).toBe(true);
  const ledgerCalls = () =>
    request.mock.calls.filter(([url]) => url.endsWith("/outcome")).length;
  const outcomes = ledgerCalls();
  await act(async () => {
    release();
    await pause();
  });
  expect(ledgerCalls()).toBe(outcomes);
  expect(mount).toHaveBeenCalledTimes(2);
  expect(await restore()).toEqual(current);
});

it("模型响应未到时源码切换不会隐藏待挂载的预览容器", async () => {
  await openSaved();
  await type("增加新场次");
  await click("修改");
  const normal = request.getMockImplementation()!;
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  request.mockImplementationOnce(async (url, init) => {
    await gate;
    return normal(url, init);
  });
  await click("同意并发送");
  const source = [...document.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === "源码",
  )!;
  const disabledWhileLoading = source.disabled;
  await act(async () => {
    release();
    await pause();
  });
  expect(disabledWhileLoading).toBe(true);
  expect(document.body.textContent).toContain("候选 V2");
  expect(source.disabled).toBe(false);
});

it("候选预览被移除后采用失败，保留当前存档", async () => {
  await openSaved();
  await tryEdit();
  const current = await restore();
  document.querySelector(".preview-layer iframe")!.remove();
  await click("采用此版");
  expect((await restore())!.revision).toBe(current!.revision);
  expect(document.body.textContent).toContain("预览已失效");
});
