import {
  checkBase,
  digest,
  repairable,
  type Answer,
  type Client,
  type Message,
  type Model,
  type Project,
  type Artifact,
  type Quota,
} from "./core";
import { binding, editBase, sourceBytes } from "./versions";
import { mount } from "./preview";

export type EditRequest = {
  project: Project;
  turn: Message[];
  provider?: Model;
};
export function validateEdit({ project, turn }: EditRequest) {
  if (
    !turn.length ||
    !turn.at(-1)?.text.trim() ||
    turn.length > 9 ||
    turn.reduce((n, m) => n + [...m.text].length, 0) > 4000
  )
    throw Error("INVALID_INPUT");
  if (sourceBytes(project) > 128 * 1024) throw Error("LIMIT");
  const base = editBase(project);
  if (
    [base.html, base.css, base.js, base.title, ...turn.map((m) => m.text)].some(
      (x) =>
        /sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9_]{16,}|PRIVATE KEY|bearer\s+[a-z0-9._-]{10,}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b|\b\d{17}[0-9x]\b/i.test(
          x,
        ),
    )
  )
    throw Error("SENSITIVE_INPUT");
}

// 新预览覆盖旧帧，但不挪动旧 DOM。放弃和加载失败可以立即恢复原预览。
export async function stage(
  host: HTMLElement,
  a: Artifact,
  ctrl: AbortController,
) {
  const layer = document.createElement("div");
  layer.className = "preview-layer";
  host.append(layer);
  ctrl.signal.addEventListener("abort", () => layer.remove(), { once: true });
  try {
    const failure = await mount(layer, a, ctrl.signal);
    if (failure) layer.remove();
    return { layer, failure };
  } catch (e) {
    layer.remove();
    throw e;
  }
}

export type EditEvents = {
  pairing: (code: string) => void;
  progress: (step: string) => void;
  settlement: (state: "pending" | "confirmed" | "unknown") => void;
  refresh: () => void;
};
export async function executeEdit(
  client: Client,
  req: EditRequest,
  host: HTMLElement,
  ctrl: AbortController,
  events: EditEvents,
) {
  const { project, turn, provider } = req;
  const signal = ctrl.signal;
  const id = crypto.randomUUID();
  const tags = binding(project);
  const body = {
    projectId: project.projectId,
    base: editBase(project),
    sourceApproved: true,
    messages: turn,
  };
  validateEdit(req);
  if ((await digest(project.artifact)) !== project.artifact.sha256)
    throw Error("BASE_MISMATCH");
  const guard = async () => {
    signal.throwIfAborted();
    await checkBase(project);
    signal.throwIfAborted();
  };
  await guard();
  let response: Answer;
  if (provider) {
    const auth = await client.request<{ code: string; requestId: string }>(
      "key-intents/edits",
      { ...body, provider: provider.provider, model: provider.model },
      id,
      signal,
    );
    if (auth.requestId !== id) throw Error("STALE_ATTEMPT");
    const cancel = () => {
      void client.request("key-intents/" + id + "/cancel", {}).catch(() => {});
    };
    if (signal.aborted) {
      cancel();
      signal.throwIfAborted();
    }
    signal.addEventListener("abort", cancel, { once: true });
    events.pairing(auth.code);
    try {
      response = await client.poll(id, signal);
    } finally {
      signal.removeEventListener("abort", cancel);
      events.pairing("");
    }
  } else response = await client.request<Answer>("edits", body, id, signal);
  for (let attempt = 0; attempt <= 1; attempt++) {
    await guard();
    if (
      response.requestId !== id ||
      response.attempt !== attempt ||
      response.projectId !== tags.projectId ||
      response.baseRevision !== tags.baseRevision ||
      response.baseVersionId !== tags.baseVersionId
    )
      throw Error("STALE_ATTEMPT");
    if (!attempt && response.kind !== "artifact") {
      const question =
        response.question ??
        [response.limitation, response.proposal].join("。");
      return { question, proposal: response.proposal };
    }
    const a = response.artifact;
    if (!a || a.artifactId === tags.baseVersionId)
      throw Error("INVALID_ARTIFACT");
    const proof = {
      ...tags,
      attempt,
      artifactId: a.artifactId,
      sha256: a.sha256,
    };
    events.progress("正在打开候选预览");
    const { layer, failure } = await stage(host, a, ctrl);
    await guard();
    if (failure && !provider && attempt === 0 && repairable(failure)) {
      events.progress("正在修复候选启动错误（1/1）");
      response = await client.request<Answer>(
        "generations/" + id + "/repair",
        { ...proof, ...failure },
        undefined,
        signal,
      );
      continue;
    }
    if (!provider) {
      events.settlement("pending");
      const confirm = () =>
        client.request<Quota>("generations/" + id + "/outcome", {
          ...proof,
          result: failure ? "failed" : "mounted",
        });
      // 只重送幂等回执。放弃已挂载的候选不能取消结算。
      void confirm()
        .catch(() => confirm())
        .then(
          () => events.settlement("confirmed"),
          () => events.settlement("unknown"),
        )
        .finally(events.refresh);
    }
    if (failure) throw Error("PREVIEW_FAILED");
    return { artifact: a, layer, attempt };
  }
  throw Error("PREVIEW_FAILED");
}
