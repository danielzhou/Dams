import "fake-indexeddb/auto";
import { it, expect, beforeEach } from "vitest";
import {
  digest,
  save as persist,
  restore,
  library,
  checkBase,
  type Artifact,
  type Project,
} from "./core";
import {
  historyOf,
  propose,
  transition,
  editBase,
  sourceBytes,
  binding,
} from "./versions";
import { validateEdit } from "./edit";

const save = (p: Project, revision?: string, ready?: () => boolean) =>
  persist(p, revision, ready, () => true);
let base: Project;
async function art(name: string) {
  const a: Artifact = {
    html: "<main>" + name + "</main>",
    css: "main{}",
    js: "",
    formatVersion: 1,
    artifactId: crypto.randomUUID(),
    sha256: "",
    title: name,
    summary: "生成" + name,
  };
  a.sha256 = await digest(a);
  return a;
}
async function candidate(p: Project, name: string) {
  return propose(
    p,
    await art(name),
    [{ role: "user", text: "改为" + name }],
    false,
  );
}
beforeEach(async () => {
  await new Promise<void>((r) => {
    indexedDB.deleteDatabase("dams.studio.v1").onsuccess = () => r();
  });
  base = {
    revision: crypto.randomUUID(),
    projectId: crypto.randomUUID(),
    artifact: await art("初版"),
    messages: [],
    savedAt: 1,
  };
  await save(base);
});
it("兼容 A 格式，首次采用才升级，恢复后无法复用旧修订号", async () => {
  const v1 = (await restore())!;
  expect(v1.history).toBeUndefined();
  const v2 = transition(v1, await candidate(v1, "增加周三"));
  await save(v2, v1.revision);
  expect(await restore()).toEqual(v2);
  const oldCandidate = await candidate(v1, "被丢弃的方案");
  const again = transition(v2);
  await save(again, v2.revision);
  expect(again.revision).not.toBe(v1.revision);
  expect(again.artifact).toEqual(v1.artifact);
  expect(() => transition(again, oldCandidate)).toThrow("STORE_CONFLICT");
  await expect(checkBase(v1)).rejects.toThrow("STORE_CONFLICT");
  expect(historyOf(again).nextNumber).toBe(3);
  expect(transition(again).artifact).toEqual(v2.artifact);
});
it("两标签冲突，CAS 只允许一项成功", async () => {
  const a = transition(base, await candidate(base, "a"));
  const b = transition(base, await candidate(base, "b"));
  const results = await Promise.allSettled([
    save(a, base.revision),
    save(b, base.revision),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect([a.revision, b.revision]).toContain((await restore())!.revision);
});
it("上版摘要损坏只读当前版，不能恢复", async () => {
  const p = transition(base, await candidate(base, "new"));
  p.history!.previous!.artifact.sha256 = "invalid";
  await save(p, base.revision);
  const recovered = (await restore())!;
  expect(recovered.artifact.title).toBe("new");
  expect(recovered.history?.damaged).toBe(true);
  expect(() => transition(recovered)).toThrow("HISTORY_CORRUPT");
});
it("采用只保留两份，恢复不沿用撤回的对话，发送数据没有历史", async () => {
  const b = transition(base, await candidate(base, "周三"));
  const c = transition(b, await candidate(b, "白色"));
  const d = transition(c);
  expect(historyOf(c).previous?.number).toBe(2);
  expect(d.messages).toEqual(b.messages);
  expect(JSON.stringify(editBase(d))).not.toContain("白色");
  expect(binding(d).baseRevision).toBe(d.revision);
  expect(sourceBytes(d)).toBe(
    Buffer.byteLength(d.artifact.html + d.artifact.css),
  );
  const next = transition(d, await candidate(d, "新标题"));
  expect(historyOf(next).current.number).toBe(4);
  expect(JSON.stringify(next)).not.toContain("白色");
});
it("超限与敏感数据在浏览器拒绝，不能发送源码", async () => {
  const input = {
    project: base,
    turn: [{ role: "user" as const, text: "修改" }],
  };
  expect(() => validateEdit(input)).not.toThrow();
  base.artifact.html = "x".repeat(128 * 1024);
  expect(() => validateEdit(input)).toThrow("LIMIT");
  base.artifact.html = "sk-" + crypto.randomUUID();
  expect(() => validateEdit(input)).toThrow("SENSITIVE_INPUT");
});

it("保留最近 20 对消息；版本标识相同也不能跨项目采用", async () => {
  base.messages = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    text: "记录" + i,
  }));
  const c = await candidate(base, "本次修改");
  expect(c.version.messages.length).toBe(40);
  expect(c.version.truncated).toBe(true);
  expect(c.version.messages[0].text).toBe("记录2");
  expect(() =>
    transition({ ...base, projectId: crypto.randomUUID() }, c),
  ).toThrow("STORE_CONFLICT");
});

it("写事务前预览失效，不更新两份版本", async () => {
  const candidateVersion = await candidate(base, "未保存的候选");
  const next = transition(base, candidateVersion);
  await expect(save(next, base.revision, () => false)).rejects.toThrow(
    "PREVIEW_UNAVAILABLE",
  );
  expect(await restore()).toEqual(base);
});

it("关闭改版后仍可读取已有双版本存档", async () => {
  const next = transition(base, await candidate(base, "已采用的候选"));
  await save(next, base.revision);
  await expect(persist(transition(next), next.revision)).rejects.toThrow(
    "EDITS_DISABLED",
  );
  let checks = 0;
  await expect(
    persist(transition(next), next.revision, undefined, () => ++checks === 1),
  ).rejects.toThrow("EDITS_DISABLED");
  expect(await restore()).toEqual(next);
});

it("三项目隔离，旧 current 存档仍可读，争用同一个空位只允许保存一次", async () => {
  const create = async (index: number, title: string): Promise<Project> => ({
    ...base,
    projectId: crypto.randomUUID(),
    revision: crypto.randomUUID(),
    slot: index,
    artifact: await art(title),
  });
  const second = await create(1, "数独");
  const conflict = await create(1, "另一个标签");
  const results = await Promise.allSettled([save(second), save(conflict)]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const existing = (await restore(1))!;
  const third = await create(2, "看板");
  await save(third);
  const v2 = transition(existing, await candidate(existing, "标题"));
  await save(v2, existing.revision);
  expect(await restore(1)).toEqual(v2);
  const old = transition(v2);
  await save(old, v2.revision);
  expect(await restore(1)).toEqual(old);
  expect(await restore()).toEqual(base);
  expect(await restore(2)).toEqual(third);
  expect((await library()).projects).toHaveLength(3);
  await expect(checkBase(existing)).rejects.toThrow("STORE_CONFLICT");
  await checkBase(third);
});
