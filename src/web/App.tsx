import {
  Authorization,
  Composer,
  channelError,
  type Access,
  type Catalog,
} from "./Composer";
import { VersionPanel } from "./VersionPanel";
import { interrupted, markEdit } from "./versions";
import { flushSync } from "react-dom";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Code2,
  Coins,
  Eye,
  GalleryHorizontalEnd,
  Github,
  LayoutGrid,
  LoaderCircle,
  Monitor,
  Smartphone,
  Sparkles,
  TriangleAlert,
  Volleyball,
  BookOpen,
  History,
} from "lucide-react";
import {
  Client,
  settle,
  previewError,
  type Settlement,
  type Model,
  type Project,
  type Quota,
  type Answer,
  type Message,
  type Artifact,
  errorText,
  repairable,
  asSource,
  library,
  projectUsage,
  checkBase,
  save,
} from "./core";
import { mount } from "./preview";
import { Landscape, Mark } from "./Landscape";

const samples = [
  {
    name: "俱乐部网站",
    icon: Volleyball,
    text: "给我做一个叫「周末球局」的羽毛球俱乐部网站，深绿配米白。首页介绍俱乐部，列出周六上午的双打训练和周日下午的自由组局。能按周六、周日筛选，点场次可看详情，返回时保留筛选。",
  },
  {
    name: "作品集",
    icon: GalleryHorizontalEnd,
    text: "创建一个叫「碎片档案」的摄影作品集，使用杂志风格的排版和纯 CSS 色块插画。按自然和建筑筛选，点击作品可以展开简介。",
  },
  {
    name: "任务看板",
    icon: LayoutGrid,
    text: "做一个个人任务看板，分待办、进行中、已完成。可以加任务、改状态，只看未完成的任务。",
  },
  {
    name: "阅读计划",
    icon: BookOpen,
    text: "做一个阅读计划工具，输入总页数、每天阅读的页数，向上取整计算读完所需天数。用清爽的浅色设计。",
  },
];
const client = new Client();

type Phase =
  | "home"
  | "generating"
  | "pair"
  | "clarify"
  | "loading"
  | "repair"
  | "ready"
  | "error";
export function App() {
  const [previewBusy, setPreviewBusy] = useState(false);
  const [editingBusy, setEditingBusy] = useState(false);
  const [versionSlot, setVersionSlot] = useState<HTMLDivElement | null>(null);
  const [phase, setPhase] = useState<Phase>("home");
  const [text, setText] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [active, setActive] = useState<Artifact>();
  const [saved, setSaved] = useState<Project>();
  const [pending, setPending] = useState<Project>();
  const [busySave, setBusySave] = useState(false);
  const [err, setErr] = useState("");
  const [warning, setWarning] = useState("");
  const [quota, setQuota] = useState<Quota>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [provider, setProvider] = useState<Model>();
  const [pair, setPair] = useState("");
  const [code, setCode] = useState(false);
  const [small, setSmall] = useState(false);
  const [proposal, setProposal] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [damaged, setDamaged] = useState<number[]>([]);
  const [replaceRevision, setReplaceRevision] = useState("");
  const destination = useRef<{ slot: number; base?: string }>({ slot: 0 });
  const [repaired, setRepaired] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const home = phase === "home";
  const access = quota && catalog ? { quota, catalog } : undefined;
  const slots = quota?.limit ?? 0;
  const occupied = projects.length + damaged.length;
  const full = slots > 0 && occupied >= slots;
  const replacement = projects.find((p) => p.revision === replaceRevision);
  const reason = channelError(access, provider, home ? undefined : saved);
  const hasChoice = projects.some((p) => !channelError(access, provider, p));
  const canStart = storageReady && (home && full ? hasChoice : !reason);
  const remaining = (p?: Project) =>
    quota
      ? (projectUsage(quota, p)?.available ??
        (quota.available > 0 ? quota.roundLimit : 0))
      : undefined;
  const usage = quota && !home ? projectUsage(quota, saved) : undefined;
  const [settling, setSettling] = useState<Settlement>();
  const frame = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const controller = useRef<AbortController | null>(null);
  const project = useRef("");
  const request = useRef("");
  const locking = useRef(false);

  const loading = ["generating", "loading", "repair"].includes(phase);
  const latest = useRef<Promise<Access | undefined> | null>(null);
  const refresh = async () => {
    const timeout = AbortSignal.timeout(8000);
    const read = Promise.all([
      client.request<Quota>("quota", undefined, undefined, timeout),
      client.request<Catalog>("providers", undefined, undefined, timeout),
    ]).then(
      ([quota, catalog]) =>
        quota.projects && quota.roundLimit > 0 ? { quota, catalog } : undefined,
      () => undefined,
    );
    latest.current = read;
    const result = await read;
    if (latest.current === read) {
      setQuota(result?.quota);
      setCatalog(result?.catalog);
    }
    // A focus or receipt refresh can supersede an operation's own read.
    // Follow it instead of interpreting an older response as a disabled flag.
    let current: Promise<Access | undefined> = read;
    let state: Access | undefined = result;
    while (latest.current && latest.current !== current) {
      current = latest.current;
      state = await current;
    }
    return state;
  };
  useEffect(() => {
    if (!quota?.resetAt) return;
    const delay = Date.parse(quota.resetAt) - Date.now();
    if (!Number.isFinite(delay) || delay < 0) return;
    const timer = window.setTimeout(() => void refresh(), delay + 250);
    return () => window.clearTimeout(timer);
  }, [quota?.resetAt]);
  useEffect(() => {
    if (!home) return;
    let active = true;
    let serial = 0;
    const load = async () => {
      const read = ++serial;
      try {
        const { projects, damaged } = await library();
        if (!active || read !== serial) return;
        setProjects(projects);
        setDamaged(damaged);
        if (damaged.length) setWarning("有项目存档损坏，已保留原数据。");
        if (projects.some(interrupted))
          setWarning("上次修改未应用，保留最后保存的版本。");
        markEdit();
      } catch {
        if (active) setWarning("本地存储不可用，可临时试用，无法保证保存。");
      } finally {
        if (active && read === serial) setStorageReady(true);
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.removeEventListener("focus", load);
    };
  }, [home]);
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      controller.current?.abort();
    };
  }, []);
  function goHome() {
    if (busySave || editingBusy) return;
    if (
      pending &&
      !window.confirm("作品未保存，离开后会丢失本次改动。继续吗？")
    )
      return;
    controller.current?.abort();
    if (pair && request.current)
      void client
        .request("key-intents/" + request.current + "/cancel", {})
        .catch(() => {});
    setRepaired(false);
    setStorageReady(false);
    setSaved(undefined);
    setReplaceRevision("");
    setConfirm(false);
    setPhase("home");
    setErr("");
    setText("");
    setCode(false);
    setActive(undefined);
    setPair("");
    setPending(undefined);
    setMessages([]);
    setProposal("");
    setSmall(false);
    setSettling(undefined);
    locking.current = false;
    refresh();
  }
  async function persist(p: Project) {
    setBusySave(true);
    try {
      await save(p, destination.current.base);
      setSaved(p);
      markEdit();
      setPending(undefined);
      setWarning("");
    } catch (e) {
      setPending(p);
      setWarning(
        (e as Error).message === "STORE_CONFLICT"
          ? errorText(e)
          : "未保存，关闭页面会丢失本次作品。",
      );
    } finally {
      setBusySave(false);
    }
  }
  async function reopen(saved: Project) {
    if (!storageReady || locking.current) return;
    setSaved(saved);
    project.current = saved.projectId;
    locking.current = true;
    const ctrl = (controller.current = new AbortController());
    flushSync(() => {
      setActive(saved.artifact);
      setMessages(saved.messages);
      setPhase("loading");
      setErr("");
    });
    try {
      const failure = await mount(frame.current!, saved.artifact, ctrl.signal);
      if (failure) throw previewError(failure);
      setPhase("ready");
    } catch (e) {
      if (!ctrl.signal.aborted) {
        // 恢复失败不表示用户同意替换现有记录。回到首页走完整的新建确认。
        setPhase("home");
        setActive(undefined);
        setMessages([]);
        setText(saved.messages[0]?.text ?? "");
        setErr(errorText(e));
      }
    } finally {
      if (!ctrl.signal.aborted) locking.current = false;
    }
  }
  async function submit(override?: string, replace = false) {
    const value = (override ?? text).trim();
    if (locking.current || !value || !canStart) return;
    if (
      [...value].length + messages.reduce((n, m) => n + [...m.text].length, 0) >
        4000 ||
      messages.length >= 9
    ) {
      setErr("描述过长，请精简到 4000 字以内。");
      return;
    }
    if (
      /sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{16,}|PRIVATE KEY/i.test(
        value,
      )
    ) {
      setText("");
      setErr("请勿将密钥写入需求。请在独立授权页使用个人密钥。");
      return;
    }
    if (home) {
      if (full && !replace) {
        setReplaceRevision("");
        setConfirm(true);
        return;
      }
      if (
        replace &&
        (!replacement || channelError(access, provider, replacement))
      )
        return;
      const occupiedSlots = new Set([
        ...projects.map((p) => p.slot ?? 0),
        ...damaged,
      ]);
      const index = replace
        ? (replacement?.slot ?? 0)
        : Array.from({ length: slots }, (_, i) => i).find(
            (i) => !occupiedSlots.has(i),
          );
      if (index === undefined) return;
      destination.current = {
        slot: index,
        base: replace ? replacement?.revision : undefined,
      };
      project.current = replace ? replacement!.projectId : crypto.randomUUID();
      setSaved(replace ? replacement : undefined);
    }
    locking.current = true;
    setRepaired(false);
    setConfirm(false);
    setErr("");
    setProposal("");
    setActive(undefined);
    setCode(false);
    controller.current?.abort();
    const list: Message[] = [...messages, { role: "user", text: value }];

    const id = (request.current = crypto.randomUUID());
    const ctrl = (controller.current = new AbortController());
    const signal = ctrl.signal;
    const input = {
      projectId: project.current,
      messages: list,
      ...(destination.current.slot === 0 && quota?.projects[""]
        ? { legacySlot: true }
        : {}),
    };
    setMessages(list);
    setPhase("generating");
    setText("");
    try {
      if (home && replace && replacement) await checkBase(replacement);
      signal.throwIfAborted();
      let response: Answer;
      if (provider) {
        const auth = await client.request<{ code: string }>(
          "key-intents",
          { ...input, provider: provider.provider, model: provider.model },
          id,
          signal,
        );
        signal.throwIfAborted();
        setPair(auth.code);
        setPhase("pair");
        response = await client.poll(id, signal);
      } else {
        response = await client.request<Answer>(
          "generations",
          input,
          id,
          signal,
        );
      }
      signal.throwIfAborted();
      setPair("");
      if (response.kind !== "artifact") {
        const reply =
          response.question ?? response.limitation + "。" + response.proposal;
        setMessages([...list, { role: "assistant", text: reply }]);
        setProposal(response.proposal || "");
        setPhase("clarify");
        return;
      }
      for (let attempt = 0; attempt <= 1; attempt++) {
        const a = response.artifact;
        if (!a || response.attempt !== attempt || response.requestId !== id)
          throw Error("INVALID_ARTIFACT");
        setActive(a);
        setPhase("loading");
        const meta = { artifactId: a.artifactId, attempt, sha256: a.sha256 };
        if (!frame.current) throw Error("PREVIEW_FAILED");
        const failed = await mount(frame.current, a, signal);
        signal.throwIfAborted();
        if (failed && !provider && attempt === 0 && repairable(failed)) {
          setRepaired(true);
          setPhase("repair");
          response = await client.request<Answer>(
            "generations/" + id + "/repair",
            { ...meta, ...failed },
            undefined,
            signal,
          );
          signal.throwIfAborted();
          continue;
        }
        if (!provider) {
          setSettling("pending");
          void settle(client, id, meta, failed).then((state) => {
            if (!signal.aborted) {
              setSettling(state);
              void refresh();
            }
          });
        }
        if (failed) throw previewError(failed);
        const next: Project = {
          projectId: project.current,
          ...(destination.current.slot
            ? { slot: destination.current.slot }
            : {}),
          revision: crypto.randomUUID(),
          messages: [...list, { role: "assistant", text: a.summary }],
          artifact: a,
          savedAt: Date.now(),
        };
        setMessages(next.messages);
        setPhase("ready");
        await persist(next);
        return;
      }
    } catch (e) {
      if (!signal.aborted) {
        setPair("");
        setErr(errorText(e));
        setMessages(list.slice(0, -1));
        setText(value);
        setPhase("error");
      }
    } finally {
      if (!signal.aborted) {
        locking.current = false;
        refresh();
      }
    }
  }
  function sample(v: string) {
    setText(v);
    setErr("");
    editor.current?.focus();
  }
  const composer = (
    <Composer
      {...{
        home,
        editor,
        text,
        setText,
        provider,
        setProvider,
        catalog,
        canStart,
        loading,
        submit,
      }}
    />
  );
  const status = err ? (
    <div className="error" role="alert">
      <TriangleAlert size={16} />
      {err}
    </div>
  ) : null;
  return (
    <div className={"app " + (home ? "home" : "work")}>
      {home && <Landscape />}
      <header className="nav">
        <button
          className="brand"
          disabled={busySave || editingBusy}
          onClick={goHome}
        >
          <Mark />
          Dams
        </button>
        {!home && (
          <>
            <span className="divider">/</span>
            <span className="name">{active?.title || "新项目"}</span>
          </>
        )}
        <div className="right">
          {catalog?.fixture && <span className="test">本地模拟</span>}
          <button
            className="quota"
            title={
              quota
                ? home
                  ? "同时保留 " +
                    slots +
                    " 个项目，每项目每天 " +
                    quota.roundLimit +
                    " 轮 · 点击刷新"
                  : "本项目北京时间零点重置 · 已用 " +
                    (usage?.used ?? 0) +
                    " · 预占 " +
                    (usage?.reserved ?? 0) +
                    " · 点击刷新"
                : "重新连接"
            }
            onClick={refresh}
          >
            <Coins size={16} />
            {!quota
              ? "服务未连接"
              : home
                ? "项目 " + occupied + " / " + slots
                : "今日剩余 " +
                  remaining(saved) +
                  " / " +
                  quota.roundLimit +
                  " 轮"}
          </button>
          <a
            className="github"
            aria-label="GitHub 仓库"
            href="https://github.com/danielzhou/Dams"
            target="_blank"
            rel="noreferrer"
          >
            <Github size={21} />
          </a>
        </div>
      </header>
      {home ? (
        <main className="hero">
          <div className="intro">
            <h1>
              把想法，变成<span>网页</span>
            </h1>
            <p>用自然语言创建网站和小应用，随时打开，直接使用。</p>
          </div>
          {composer}
          {status}
          {!provider && quota?.available === 0 && (!full || !hasChoice) && (
            <p className="notice">
              今日可用的项目额度已用完，北京时间零点恢复。已保存的项目仍可打开。
            </p>
          )}
          {warning && <p className="notice">{warning}</p>}
          {!provider && quota && !quota.platformAvailable && (
            <p className="notice">平台生成暂不可用，已保存的项目仍可打开。</p>
          )}
          <div className="samples">
            {samples.map((s) => (
              <button key={s.name} onClick={() => sample(s.text)}>
                <s.icon size={16} />
                {s.name}
              </button>
            ))}
          </div>
          {projects.length > 0 && (
            <section className="projects" aria-label="我的项目">
              <div className="projects-heading">
                <strong>我的项目</strong>
                <span>
                  {quota
                    ? "每个项目每天 " +
                      quota.roundLimit +
                      " 轮 · 北京时间零点重置"
                    : "本地存档"}
                </span>
              </div>
              <div className="project-grid">
                {projects.map((p, index) => (
                  <button
                    key={p.projectId}
                    className="recent"
                    disabled={!storageReady}
                    onClick={() => void reopen(p)}
                  >
                    <span>
                      <History size={14} />
                      {index === 0 ? "继续上次项目" : "打开项目"}
                      <ArrowUpRight size={16} />
                    </span>
                    <b>{p.artifact.title}</b>
                    <small>
                      V{p.history?.current.number ?? 1}{" "}
                      {quota && " · 今日剩余 " + remaining(p) + " 轮"}
                    </small>
                  </button>
                ))}
              </div>
            </section>
          )}
          {confirm && (
            <div className="shade">
              <div
                className="confirm"
                role="dialog"
                aria-modal="true"
                aria-labelledby="replace-title"
              >
                <h2 id="replace-title">已达 {slots} 个项目上限</h2>
                <p>
                  请选择要替换的项目。新作品保存成功后才会覆盖它的内容和历史，今日已用轮数不会重置。
                </p>
                <select
                  aria-label="要替换的项目"
                  value={replaceRevision}
                  onChange={(e) => setReplaceRevision(e.target.value)}
                >
                  <option value="">选择要替换的项目</option>
                  {projects.map((p) => (
                    <option
                      key={p.projectId}
                      value={p.revision}
                      disabled={!!channelError(access, provider, p)}
                    >
                      {p.artifact.title} · 剩余 {remaining(p)} 轮
                    </option>
                  ))}
                </select>
                <div>
                  <button onClick={() => setConfirm(false)}>取消</button>
                  <button
                    className="primary"
                    disabled={
                      !replacement ||
                      !!channelError(access, provider, replacement)
                    }
                    onClick={() => void submit(undefined, true)}
                  >
                    确认创建
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      ) : (
        <main className="workspace">
          <aside>
            {phase === "ready" && saved && !pending && !busySave ? (
              <VersionPanel
                project={saved}
                client={client}
                frame={frame}
                refresh={refresh}
                catalog={catalog}
                channelIssue={reason}
                provider={provider}
                setProvider={setProvider}
                busy={setEditingBusy}
                previewBusy={setPreviewBusy}
                onHome={goHome}
                onCommit={setSaved}
                display={(a) => {
                  setActive(a);
                  setCode(false);
                }}
                versionSlot={versionSlot}
                initialRepaired={repaired}
                initialSettling={settling}
              />
            ) : (
              <>
                <div className="conversation">
                  <button
                    className="back"
                    disabled={busySave || editingBusy}
                    onClick={goHome}
                  >
                    <ArrowLeft size={16} />
                    返回首页
                  </button>
                  {messages.map((m, i) => (
                    <div key={i} className={m.role}>
                      {m.role === "assistant" && (
                        <strong>
                          <Mark />
                          Dams
                        </strong>
                      )}
                      {m.text}
                    </div>
                  ))}
                  {loading && (
                    <div className="state">
                      <LoaderCircle className="spin" size={18} />
                      {phase === "repair"
                        ? "正在修复启动错误（1/1）"
                        : phase === "loading"
                          ? "正在打开预览"
                          : "正在生成作品"}
                    </div>
                  )}
                  {phase === "pair" && (
                    <Authorization pair={pair} catalog={catalog} />
                  )}
                  {phase === "clarify" && proposal && (
                    <button
                      className="primary"
                      onClick={() => void submit("接受本地版本：" + proposal)}
                    >
                      接受此范围
                    </button>
                  )}
                  {status}
                  {repaired && phase === "ready" && (
                    <div className="state">
                      <Check size={16} />
                      启动错误已修复 · 1 次
                    </div>
                  )}
                  {phase === "ready" && (
                    <div className="save">
                      {busySave ? (
                        "正在保存…"
                      ) : pending ? (
                        <>
                          {warning}
                          <button onClick={() => persist(pending)}>
                            重试保存
                          </button>
                        </>
                      ) : (
                        <>
                          <Check size={16} />
                          已保存在此浏览器
                        </>
                      )}
                      {settling === "pending" && " · 额度待确认"}
                      {settling === "expired" && " · 预占已到期，本轮未扣次"}
                      {settling === "unknown" && " · 无法确认是否扣次"}
                    </div>
                  )}
                </div>
                {["error", "clarify"].includes(phase) && composer}
                {phase === "ready" && (
                  <button className="back" onClick={goHome} disabled={busySave}>
                    <Sparkles size={16} />
                    创建其他作品
                  </button>
                )}
              </>
            )}
          </aside>
          <section className="display">
            <div className="tools">
              <div ref={setVersionSlot} className="version-slot" />
              <button
                className={!code ? "chosen" : ""}
                onClick={() => setCode(false)}
              >
                <Eye />
                预览
              </button>
              <button
                className={code ? "chosen" : ""}
                onClick={() => setCode(true)}
                disabled={!active || phase !== "ready" || previewBusy}
              >
                <Code2 />
                源码
              </button>
              <div className="right">
                <button
                  aria-label="桌面预览"
                  className={!small ? "chosen" : ""}
                  onClick={() => setSmall(false)}
                >
                  <Monitor />
                </button>
                <button
                  aria-label="手机预览"
                  className={small ? "chosen" : ""}
                  onClick={() => setSmall(true)}
                >
                  <Smartphone />
                </button>
              </div>
            </div>
            <div className="stage">
              <div
                ref={frame}
                className={
                  "frame " + (small ? "small " : "") + (code ? "hidden" : "")
                }
              />
              {code && active && <pre>{asSource(active)}</pre>}
              {phase !== "ready" && (
                <div className="waiting">
                  <Mark />
                  <span>
                    {phase === "error"
                      ? "预览未就绪"
                      : phase === "clarify"
                        ? "等待你补充需求"
                        : phase === "pair"
                          ? "等待单次授权"
                          : "正在准备你的作品…"}
                  </span>
                </div>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
