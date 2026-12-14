import { flushSync } from "react-dom";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  Code2,
  Coins,
  Copy,
  Eye,
  GalleryHorizontalEnd,
  Github,
  KeyRound,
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
  type Model,
  type Project,
  type Quota,
  type Answer,
  type Message,
  type Artifact,
  errorText,
  repairable,
  asSource,
  restore,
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
type Catalog = { models: Model[] | null; keyOrigin: string; fixture: boolean };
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
  const [menu, setMenu] = useState(false);
  const [pair, setPair] = useState("");
  const [code, setCode] = useState(false);
  const [small, setSmall] = useState(false);
  const [proposal, setProposal] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [repaired, setRepaired] = useState(false);
  const [copied, setCopied] = useState(false);
  const [canStart, setCanStart] = useState(false);
  const [settling, setSettling] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const controller = useRef<AbortController | null>(null);
  const project = useRef("");
  const request = useRef("");
  const locking = useRef(false);
  const home = phase === "home";
  const loading = ["generating", "loading", "repair"].includes(phase);
  const refreshId = useRef(0);
  const refresh = async () => {
    const rev = ++refreshId.current;
    try {
      const [q, c] = await Promise.all([
        client.request<Quota>("quota"),
        client.request<Catalog>("providers"),
      ]);
      if (rev === refreshId.current) {
        setQuota(q);
        setCatalog(c);
      }
    } catch {
      if (rev === refreshId.current) setQuota(undefined);
    }
  };
  useEffect(() => {
    restore()
      .then((p) => setSaved(p))
      .catch(() =>
        setWarning("本地存储不可用或记录损坏。可临时试用，无法保证保存。"),
      )
      .finally(() => setCanStart(true));
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      controller.current?.abort();
    };
  }, []);
  function goHome() {
    if (busySave) return;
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
    setPhase("home");
    setErr("");
    setText("");
    setCode(false);
    setActive(undefined);
    setPair("");
    setPending(undefined);
    setMessages([]);
    setProposal("");
    setMenu(false);
    setSmall(false);
    setSettling(false);
    locking.current = false;
    refresh();
  }
  async function persist(p: Project) {
    setBusySave(true);
    try {
      await save(p, saved?.revision);
      setSaved(p);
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
  async function reopen() {
    if (!saved || locking.current) return;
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
      if (await mount(frame.current!, saved.artifact, ctrl.signal))
        throw Error("PREVIEW_FAILED");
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
    if (home && saved && !replace) {
      setConfirm(true);
      return;
    }
    locking.current = true;
    setRepaired(false);
    setConfirm(false);
    setMenu(false);
    setCopied(false);
    setErr("");
    setProposal("");
    setActive(undefined);
    setCode(false);
    controller.current?.abort();
    const list: Message[] = [...messages, { role: "user", text: value }];
    if (home) project.current = crypto.randomUUID();
    const id = (request.current = crypto.randomUUID());
    const ctrl = (controller.current = new AbortController());
    const signal = ctrl.signal;
    const input = { projectId: project.current, messages: list };
    setMessages(list);
    setPhase("generating");
    setText("");
    try {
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
          setSettling(true);
          const report = () =>
            client.request<Quota>("generations/" + id + "/outcome", {
              ...meta,
              result: failed ? "failed" : "mounted",
            });
          void report()
            .catch(() => report())
            .then((q) => {
              if (!signal.aborted) {
                refreshId.current++;
                setQuota(q);
                setSettling(false);
              }
            })
            .catch(() => {});
        }
        if (failed) throw Error("PREVIEW_FAILED");
        const next: Project = {
          projectId: project.current,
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
    <div className={"composer " + (home ? "wide" : "")}>
      <textarea
        aria-label="描述你的想法"
        value={text}
        ref={editor}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          home
            ? "描述你的想法，例如「做一个可以筛选作品的摄影网站」"
            : "补充或修改你的需求…"
        }
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      <div className="actions">
        <button
          className="select"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <Sparkles size={16} />
          {provider?.model ?? "DeepSeek Flash"}
          <ChevronDown size={15} />
        </button>
        {menu && (
          <>
            <div className="dismiss" onClick={() => setMenu(false)} />
            <div className="menu">
              <button
                onClick={() => {
                  setProvider(undefined);
                  setMenu(false);
                }}
              >
                平台 DeepSeek {!provider && <Check size={15} />}
              </button>
              <div className="sep">个人密钥 · 费用由你承担</div>
              {catalog?.models?.map((m) => (
                <button
                  key={m.provider}
                  onClick={() => {
                    setProvider(m);
                    setMenu(false);
                  }}
                >
                  {m.model} · {m.region}
                  {provider?.provider === m.provider && <Check size={15} />}
                </button>
              ))}
              {!catalog?.models?.length && <p>暂未开放个人密钥渠道</p>}
            </div>
          </>
        )}
        <span className="payer">{provider ? "个人付费" : "平台额度"}</span>
        <button
          className="primary"
          disabled={!canStart || !text.trim() || loading}
          onClick={() => void submit()}
        >
          {home ? "开始创建" : "发送"}
          <ArrowUp size={18} />
        </button>
      </div>
    </div>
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
        <button className="brand" disabled={busySave} onClick={goHome}>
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
                ? "本浏览器每日 3 次，北京时间零点重置 · 已用 " +
                  quota.used +
                  " · 预占 " +
                  quota.reserved +
                  " · 点击刷新"
                : "重新连接"
            }
            onClick={refresh}
          >
            <Coins size={16} />
            {quota
              ? "今日剩余 " + quota.available + " / " + quota.limit
              : "服务未连接"}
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
          {!provider && quota?.available === 0 && (
            <p className="notice">本浏览器今日次数已用完，北京时间零点恢复。</p>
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
          {saved && (
            <button className="recent" onClick={reopen}>
              <History size={17} />
              继续上次项目 <b>{saved.artifact.title}</b>
              <ArrowUpRight size={16} />
            </button>
          )}
          {confirm && (
            <div className="shade">
              <div className="confirm" role="dialog">
                <h2>创建新项目？</h2>
                <p>
                  此浏览器仅保留一个项目。新作品保存成功后将替换「
                  {saved?.artifact.title}」。
                </p>
                <div>
                  <button onClick={() => setConfirm(false)}>取消</button>
                  <button
                    className="primary"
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
            <div className="conversation">
              <button className="back" disabled={busySave} onClick={goHome}>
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
                <div className="author">
                  <KeyRound size={19} />
                  <h3>单次模型授权</h3>
                  <p>
                    请将配对码粘贴至独立授权页。仅在该页面输入个人密钥，费用由你承担。
                  </p>
                  <code>{pair}</code>
                  <button
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(pair);
                        setCopied(true);
                      } catch {
                        setCopied(false);
                      }
                    }}
                  >
                    <Copy size={16} />
                    {copied ? "已复制" : "复制配对码"}
                  </button>
                  <a
                    href={catalog?.keyOrigin}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    打开授权页 <ArrowUpRight size={16} />
                  </a>
                </div>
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
                      <button onClick={() => persist(pending)}>重试保存</button>
                    </>
                  ) : (
                    <>
                      <Check size={16} />
                      已保存在此浏览器
                    </>
                  )}
                  {settling && " · 额度待确认"}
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
          </aside>
          <section className="display">
            <div className="tools">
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
                disabled={!active || phase !== "ready"}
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
