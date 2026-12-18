import { pack, type Version, type History } from "./versions";
export type Message = { role: "user" | "assistant"; text: string };
export type Artifact = {
  title: string;
  summary: string;
  html: string;
  css: string;
  js: string;
  artifactId: string;
  formatVersion: number;
  sha256: string;
};
export type Project = {
  slot?: number;
  history?: History;
  projectId: string;
  revision: string;
  savedAt: number;
  messages: Message[];
  artifact: Artifact;
};
export type Failure = { category: string; line: number; column: number };
export type Answer = {
  projectId?: string;
  baseVersionId?: string;
  baseRevision?: string;
  kind: "clarify" | "scope" | "artifact";
  question?: string;
  limitation?: string;
  proposal?: string;
  attempt: number;
  artifact?: Artifact;
  requestId: string;
};
export type Model = { provider: string; model: string; region: string };
export type Usage = { used: number; reserved: number; available: number };
export type Quota = {
  roundLimit: number;
  projects: Record<string, Usage>;
  limit: number;
  used: number;
  available: number;
  reserved: number;
  resetAt: string;
  platformAvailable: boolean;
};

const dbName = "dams.studio.v1";
function openStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("studio");
    req.onblocked = () => reject(Error("STORE_CONFLICT"));
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}
async function transaction<T>(
  action: (s: IDBObjectStore, done: (x: T) => void) => void,
) {
  const db = await openStore();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction("studio", "readwrite");
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? Error("STORE_CONFLICT"));
      action(tx.objectStore("studio"), (v) => (value = v));
    });
  } finally {
    db.close();
  }
}
async function slot<T>(key: string, init?: T) {
  return transaction<T | undefined>((s, done) => {
    const get = s.get(key);
    get.onsuccess = () => {
      if (get.result === undefined && init !== undefined) s.add(init, key);
      done(get.result ?? init);
    };
  });
}
async function encryptionKey() {
  const k = await slot<CryptoKey>("key");
  if (k) return k;
  const fresh = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return (await slot("key", fresh))!;
}
const encode = (s: string) => new TextEncoder().encode(s);
type Snapshot = {
  revision: string;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  version: number;
};
export async function digest(a: Artifact) {
  const data = await crypto.subtle.digest(
    "SHA-256",
    encode([a.html, a.css, a.js].join("\0")),
  );
  return [...new Uint8Array(data)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
const crypt = (s: Pick<Snapshot, "revision" | "iv" | "version">) => ({
  name: "AES-GCM",
  iv: s.iv,
  additionalData: encode(
    dbName + (s.version === 2 ? ":v2:" : ":") + s.revision,
  ),
});
// Slot 0 keeps the original v1/v2 key, IV and associated data intact.
function projectKey(index = 0) {
  if (!Number.isInteger(index) || index < 0) throw Error("INVALID_ARTIFACT");
  return index ? "project:" + index : "current";
}
export async function library() {
  const keys = await transaction<IDBValidKey[]>((store, done) => {
    const query = store.getAllKeys();
    query.onsuccess = () => done(query.result);
  });
  const indexes = keys.flatMap((key) =>
    key === "current"
      ? [0]
      : typeof key === "string" && /^project:[1-9]\d*$/.test(key)
        ? [Number(key.slice(8))]
        : [],
  );
  const projects: Project[] = [];
  const damaged: number[] = [];
  for (const index of indexes) {
    try {
      const p = await restore(index);
      if (p) projects.push(p);
    } catch {
      damaged.push(index);
    }
  }
  return { projects: projects.sort((a, b) => b.savedAt - a.savedAt), damaged };
}
export function projectUsage(q: Quota, p?: Project) {
  if (!p) return;
  return q.projects[p.projectId] ?? (!p.slot ? q.projects[""] : undefined);
}
export async function checkBase(p: Project) {
  const record = await slot<Snapshot>(projectKey(p.slot));
  if (!record || record.revision !== p.revision) throw Error("STORE_CONFLICT");
}
export async function save(
  project: Project,
  base?: string,
  ready?: () => boolean,
  allowEdit?: () => boolean,
) {
  if (project.history?.damaged) throw Error("HISTORY_CORRUPT");
  if (project.history && !allowEdit?.()) throw Error("EDITS_DISABLED");
  const { projectId, revision, savedAt, history } = project;
  const value = history
    ? { projectId, revision, savedAt, ...history }
    : project;
  const meta = {
    revision: project.revision,
    iv: crypto.getRandomValues(new Uint8Array(12)),
    version: history ? 2 : 1,
  };
  const data = await crypto.subtle.encrypt(
    crypt(meta),
    await encryptionKey(),
    encode(JSON.stringify(value)),
  );
  // 在加密完成后、写事务内确认预览仍存在，覆盖保存途中失效的窗口。
  const result = await transaction<"saved" | "unavailable" | "disabled">(
    (store, done) => {
      const key = projectKey(project.slot);
      const get = store.get(key);
      get.onsuccess = () => {
        if (get.result?.revision !== base) {
          store.transaction.abort();
          return;
        }
        // 后端可在加密期间关写，事务内再次核对最新状态。
        if (history && !allowEdit?.()) {
          done("disabled");
          return;
        }
        if (ready && !ready()) {
          done("unavailable");
          return;
        }
        store.put({ ...meta, data }, key);
        done("saved");
      };
    },
  );
  if (result === "disabled") throw Error("EDITS_DISABLED");
  if (result === "unavailable") throw Error("PREVIEW_UNAVAILABLE");
}
export async function restore(index = 0) {
  const record = await slot<Snapshot>(projectKey(index));
  const project = await decode(record);
  if (project && index) project.slot = index;
  return project;
}
async function decode(record?: Snapshot) {
  if (!record) return;
  const k = await slot<CryptoKey>("key");
  if (!k || ![1, 2].includes(record.version)) throw Error("STORE_CONFLICT");
  const plain = await crypto.subtle.decrypt(crypt(record), k, record.data);
  const p = JSON.parse(new TextDecoder().decode(plain));
  if (p.revision !== record.revision || !p.projectId)
    throw Error("INVALID_ARTIFACT");
  if (record.version === 1) {
    if (!(await validArtifact(p.artifact)) || !validMessages(p.messages))
      throw Error("INVALID_ARTIFACT");
    return p as Project;
  }
  const { current, previous, nextNumber } = p as History;
  if (
    !(await validVersion(current)) ||
    !Number.isSafeInteger(nextNumber) ||
    nextNumber <= current.number
  )
    throw Error("INVALID_ARTIFACT");
  if (
    previous &&
    (!(await validVersion(previous)) ||
      previous.number >= nextNumber ||
      previous.number === current.number ||
      previous.versionId === current.versionId)
  ) {
    return pack(p.projectId, p.revision, p.savedAt, {
      current,
      nextNumber,
      damaged: true,
    });
  }
  return pack(p.projectId, p.revision, p.savedAt, {
    current,
    previous,
    nextNumber,
  });
}

function validMessages(ms: Message[]) {
  return (
    Array.isArray(ms) &&
    ms.every(
      (x) =>
        x &&
        (x.role === "assistant" || x.role === "user") &&
        typeof x.text === "string",
    )
  );
}
async function validArtifact(a: Artifact) {
  return (
    a?.formatVersion === 1 &&
    !!a.artifactId &&
    [a.html, a.css, a.js, a.summary, a.title].every(
      (x) => typeof x === "string",
    ) &&
    a.sha256 === (await digest(a))
  );
}
async function validVersion(v: Version) {
  return (
    Number.isSafeInteger(v?.number) &&
    v.number > 0 &&
    v.versionId === v.artifact?.artifactId &&
    validMessages(v.messages) &&
    (await validArtifact(v.artifact))
  );
}

const api = (
  import.meta.env.VITE_API_ORIGIN ||
  (globalThis.location?.hostname === "127.0.0.1" ||
  globalThis.location?.hostname === "localhost"
    ? "http://127.0.0.1:8080"
    : "")
).replace(/\/$/, "");
export class Client {
  token = "";
  private identity = "";
  private session?: Promise<void>;
  async call<T>(
    path: string,
    body?: unknown,
    id?: string,
    auth = this.token,
    signal?: AbortSignal,
  ): Promise<T> {
    if (
      !api ||
      (!api.startsWith("https://") &&
        !(
          ["localhost", "127.0.0.1"].includes(globalThis.location?.hostname) &&
          ["http://127.0.0.1:8080", "http://127.0.0.1:18080"].includes(api)
        ))
    )
      throw Error("SERVICE_UNAVAILABLE");
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (auth) headers.Authorization = "Bearer " + auth;
    if (id) headers["Idempotency-Key"] = id;
    const timeout = AbortSignal.timeout(110000);
    const res = await fetch(api + "/v1/" + path, {
      method: body === undefined ? "GET" : "POST",
      body: JSON.stringify(body),
      headers,
      redirect: "error",
      cache: "no-store",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    const result = await res.json().catch(() => {
      throw Error("NETWORK");
    });
    if (!res.ok) throw Error(result.code || "NETWORK");
    return result;
  }
  async init(reset = false): Promise<void> {
    if (!this.identity) {
      this.identity = (await slot<string>("credential").catch(() => "")) || "";
      if (!this.identity) {
        const { credential } = await this.call<{ credential: string }>(
          "identities",
          {},
          undefined,
          "",
        );
        this.identity =
          (await slot("credential", credential).catch(() => credential)) ||
          credential;
      }
    }
    try {
      this.token = (
        await this.call<{ token: string }>(
          "sessions",
          {},
          undefined,
          this.identity,
        )
      ).token;
    } catch (err) {
      if (reset || (err as Error).message !== "SESSION_EXPIRED") throw err;
      const expired = this.identity;
      await transaction<void>((s, done) => {
        const get = s.get("credential");
        get.onsuccess = () => {
          if (get.result === expired) s.delete("credential");
          done();
        };
      });
      this.identity = "";
      return this.init(true);
    }
  }
  async ensure() {
    if (!this.token)
      await (this.session ??= this.init().finally(
        () => (this.session = undefined),
      ));
  }
  async request<T>(
    path: string,
    body?: unknown,
    id?: string,
    signal?: AbortSignal,
  ): Promise<T> {
    await this.ensure();
    try {
      return await this.call<T>(path, body, id, this.token, signal);
    } catch (e) {
      if (!(e instanceof Error) || e.message !== "SESSION_EXPIRED") throw e;
      this.token = "";
      await this.ensure();
      return this.call<T>(path, body, id, this.token, signal);
    }
  }
  async poll(id: string, signal: AbortSignal) {
    for (let i = 0; i < 145; i++) {
      if (signal.aborted) throw Error("CANCELLED");
      try {
        return await this.request<Answer>(
          "generations/" + id,
          undefined,
          undefined,
          signal,
        );
      } catch (e) {
        if (!(e instanceof Error) || e.message !== "IN_PROGRESS") throw e;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw Error("INTENT_EXPIRED");
  }
}
export function errorText(err: unknown) {
  const dict: Record<string, string> = {
    SENSITIVE_INPUT: "源码或修改要求中可能含有密钥或个人信息，已停止发送。",
    INVALID_INPUT: "请检查描述长度，移除密钥和个人信息后再试。",
    LIMIT: "输入或当前源码超过限制，请精简内容。原项目仍保留。",
    BASE_MISMATCH: "当前作品摘要不一致，请重新打开。",
    EDITS_DISABLED: "当前服务尚未开放改版，可以继续查看已保存作品。",
    CONSENT_REQUIRED: "需确认源码发送范围后才能继续。",
    HISTORY_CORRUPT: "历史记录损坏，当前版本仅可查看。",
    NO_HISTORY: "没有上一版本。",
    KEY_CONFLICT: "请求内容已变化，请重新确认。",
    SESSION_EXPIRED: "身份已失效，请重新打开页面。",
    ORIGIN_DENIED: "当前站点未授权。",
    RATE_LIMITED: "请求较多，请稍后再试。",
    BUDGET_EXHAUSTED: "今日平台调用或预算已用尽，请明天再试。",
    PROJECT_LIMIT: "本浏览器今日可用的项目名额已用完，北京时间零点恢复。",
    ROUND_LIMIT:
      "本项目今日对话轮数已用完，北京时间零点恢复。你仍可以查看或恢复已保存版本。",
    PERSONAL_QUOTA_EXHAUSTED: "本浏览器今日额度已用完，北京时间零点恢复。",
    GENERATION_REFUSED: "模型未接受请求，请调整描述。",
    INVALID_ARTIFACT: "生成结果不完整或包含不支持的内容，请重试。",
    MODEL_TIMEOUT: "模型响应超时。",
    INTENT_EXPIRED: "授权已失效，请重新发起。",
    PROVIDER_AUTH_FAILED: "供应商未接受密钥，请核对授权。",
    PROVIDER_DISABLED: "该渠道暂未开放。",
    SERVICE_UNAVAILABLE: "模型服务暂不可用。",
    PREVIEW_UNAVAILABLE: "预览已失效，已保留当前版本。请关闭本次预览后重试。",
    PREVIEW_TIMEOUT: "预览启动超时，请保持页面在前台再试。",
    PREVIEW_EMPTY: "页面未能启动，未检测到可见内容。请调整描述后重试。",
    PREVIEW_POLICY: "页面未能启动，作品使用了预览不支持的功能。",
    PREVIEW_FAILED: "页面未能启动，已停止本次预览。",
    RESULT_UNAVAILABLE: "无法确认模型结果，重试可能再次计费。",
    STORE_CONFLICT: "另一标签页已更新项目，请刷新后继续。",
    STALE_ATTEMPT: "该任务已失效，请重新创建。",
    IN_PROGRESS: "上次生成仍在进行中。",
  };
  return (
    dict[(err as Error)?.message] ?? "无法连接生成服务，请检查网络后重试。"
  );
}
export function previewError(failure: Failure) {
  switch (failure.category) {
    case "Timeout":
      return Error("PREVIEW_TIMEOUT");
    case "Empty":
      return Error("PREVIEW_EMPTY");
    case "Navigation":
    case "PolicyError":
      return Error("PREVIEW_POLICY");
    default:
      return Error("PREVIEW_FAILED");
  }
}
export const repairable = (e: Failure) =>
  ["SyntaxError", "ReferenceError", "TypeError"].includes(e.category) &&
  e.line > 0;
export function asSource(a: Artifact) {
  return (
    '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<style>\n' +
    a.css +
    "\n</style>\n</head>\n<body>\n" +
    a.html +
    "\n<script>\n" +
    a.js +
    "\n</script>\n</body>\n</html>"
  );
}

// Retry only the idempotent receipt. An aggregate balance cannot confirm a request.
export type Settlement = "pending" | "confirmed" | "expired" | "unknown";
export async function settle(
  client: Client,
  id: string,
  proof: object,
  failure: Failure | null,
): Promise<Settlement> {
  const receipt = failure
    ? { ...proof, result: "failed", category: failure.category }
    : { ...proof, result: "mounted" };
  for (let i = 0; i < 2; i++) {
    try {
      await client.request(
        "generations/" + id + "/outcome",
        receipt,
        undefined,
        AbortSignal.timeout(8000),
      );
      return "confirmed";
    } catch (err) {
      if (err instanceof Error && err.message === "RESERVATION_EXPIRED")
        return "expired";
      // Both attempts use the same request and artifact identifiers.
    }
  }
  return "unknown";
}
