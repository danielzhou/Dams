import type { Artifact, Message, Project } from "./core";

export type Version = {
  versionId: string;
  number: number;
  parentId?: string;
  createdAt: number;
  artifact: Artifact;
  messages: Message[];
  truncated?: boolean;
};
export type History = {
  current: Version;
  previous?: Version;
  nextNumber: number;
  damaged?: boolean;
};
export type Candidate = {
  projectId: string;
  baseRevision: string;
  baseVersionId: string;
  version: Version;
  personal: boolean;
};

export function historyOf(p: Project): History {
  // 旧记录第一次打开时只在内存映射，不重写 A 的快照。
  return (
    p.history ?? {
      current: {
        versionId: p.artifact.artifactId,
        number: 1,
        createdAt: p.savedAt,
        artifact: p.artifact,
        messages: p.messages,
      },
      nextNumber: 2,
    }
  );
}
export function editBase(p: Project) {
  const { title, html, css, js, sha256, artifactId } = p.artifact;
  return {
    title,
    html,
    css,
    js,
    sha256,
    versionId: artifactId,
    revision: p.revision,
  };
}
export function sourceBytes(p: Project) {
  const { html, css, js } = p.artifact;
  return new TextEncoder().encode(html + css + js).length;
}
export function binding(p: Project) {
  return {
    projectId: p.projectId,
    baseRevision: p.revision,
    baseVersionId: p.artifact.artifactId,
  };
}
export function propose(
  p: Project,
  artifact: Artifact,
  turn: Message[],
  personal: boolean,
): Candidate {
  const { current, nextNumber } = historyOf(p);
  const all: Message[] = [
    ...current.messages,
    ...turn,
    { role: "assistant", text: artifact.summary },
  ];
  return {
    ...binding(p),
    personal,
    version: {
      number: nextNumber,
      versionId: artifact.artifactId,
      parentId: current.versionId,
      messages: all.slice(-40),
      truncated: current.truncated || all.length > 40,
      artifact,
      createdAt: Date.now(),
    },
  };
}
export function pack(
  projectId: string,
  revision: string,
  savedAt: number,
  history: History,
): Project {
  return {
    projectId,
    revision,
    savedAt,
    history,
    messages: history.current.messages,
    artifact: history.current.artifact,
  };
}
// 恢复与采用都生成新的并发修订号。恢复不分配新的业务版本号。
export function transition(p: Project, candidate?: Candidate): Project {
  const h = historyOf(p);
  if (h.damaged) throw Error("HISTORY_CORRUPT");
  if (
    candidate &&
    (candidate.projectId !== p.projectId ||
      candidate.baseRevision !== p.revision ||
      candidate.baseVersionId !== h.current.versionId)
  )
    throw Error("STORE_CONFLICT");
  const target = candidate?.version ?? h.previous;
  if (!target) throw Error("NO_HISTORY");
  const next = pack(p.projectId, crypto.randomUUID(), Date.now(), {
    current: target,
    previous: h.current,
    nextNumber: h.nextNumber + (candidate ? 1 : 0),
  });
  if (p.slot) next.slot = p.slot;
  return next;
}

const marker = "dams.pending-edit";
export function markEdit(p?: Project) {
  try {
    if (p) sessionStorage.setItem(marker, p.revision);
    else sessionStorage.removeItem(marker);
  } catch {
    /* 提示标记不可用时仍以加密快照为准。 */
  }
}
export function interrupted(p: Project) {
  try {
    return sessionStorage.getItem(marker) === p.revision;
  } catch {
    return false;
  }
}
