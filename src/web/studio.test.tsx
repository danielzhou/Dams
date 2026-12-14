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
  if (path === "providers") value = { models: [], fixture: true };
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
  vi.mocked(mount).mockReset().mockResolvedValue(null);
  await new Promise<void>((done) => {
    indexedDB.deleteDatabase("dams.studio.v1").onsuccess = () => done();
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
});
describe("工作区", () => {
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
    await click("继续上次项目");
    expect(mount).toHaveBeenCalledTimes(2);
    await click("创建其他作品");
    await click("作品集");
    await click("开始创建");
    await click("取消");
    await click("开始创建");
    await click("确认创建");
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
  await render();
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
