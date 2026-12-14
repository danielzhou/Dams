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
  projectId: string;
  revision: string;
  savedAt: number;
  messages: Message[];
  artifact: Artifact;
};
export type Failure = { category: string; line: number; column: number };
export type Answer = {
  kind: "clarify" | "scope" | "artifact";
  question?: string;
  limitation?: string;
  proposal?: string;
  attempt: number;
  artifact?: Artifact;
  requestId: string;
};
export type Model = { provider: string; model: string; region: string };
export type Quota = {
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
const crypt = (s: Pick<Snapshot, "revision" | "iv">) => ({
  name: "AES-GCM",
  iv: s.iv,
  additionalData: encode(dbName + ":" + s.revision),
});
export async function save(project: Project, base?: string) {
  const meta = {
    revision: project.revision,
    iv: crypto.getRandomValues(new Uint8Array(12)),
    version: 1,
  };
  const data = await crypto.subtle.encrypt(
    crypt(meta),
    await encryptionKey(),
    encode(JSON.stringify(project)),
  );
  await transaction<void>((store, done) => {
    const get = store.get("current");
    get.onsuccess = () => {
      if (get.result?.revision !== base) {
        store.transaction.abort();
        return;
      }
      store.put({ ...meta, data }, "current");
      done();
    };
  });
}
export async function restore() {
  const record = await slot<Snapshot>("current");
  if (!record) return;
  const k = await slot<CryptoKey>("key");
  if (!k || record.version !== 1) throw Error("STORE_CONFLICT");
  const plain = await crypto.subtle.decrypt(crypt(record), k, record.data);
  const p: Project = JSON.parse(new TextDecoder().decode(plain));
  if (
    p.revision !== record.revision ||
    p.artifact.formatVersion !== 1 ||
    p.artifact.sha256 !== (await digest(p.artifact))
  )
    throw Error("INVALID_ARTIFACT");
  return p;
}

const api = (
  import.meta.env.VITE_API_ORIGIN ||
  (location.hostname === "127.0.0.1" || location.hostname === "localhost"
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
          ["localhost", "127.0.0.1"].includes(location.hostname) &&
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
    INVALID_INPUT: "请检查描述长度，移除密钥和个人信息后再试。",
    LIMIT: "描述过长，请精简内容。",
    SESSION_EXPIRED: "身份已失效，请重新打开页面。",
    ORIGIN_DENIED: "当前站点未授权。",
    RATE_LIMITED: "请求较多，请稍后再试。",
    BUDGET_EXHAUSTED: "今日平台调用或预算已用尽，请明天再试。",
    PERSONAL_QUOTA_EXHAUSTED: "本浏览器今日额度已用完，北京时间零点恢复。",
    GENERATION_REFUSED: "模型未接受请求，请调整描述。",
    INVALID_ARTIFACT: "生成结果不完整或包含不支持的内容，请重试。",
    MODEL_TIMEOUT: "模型响应超时。",
    INTENT_EXPIRED: "授权已失效，请重新发起。",
    PROVIDER_AUTH_FAILED: "供应商未接受密钥，请核对授权。",
    PROVIDER_DISABLED: "该渠道暂未开放。",
    SERVICE_UNAVAILABLE: "模型服务暂不可用。",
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
