import { createPortal } from "react-dom";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  ChevronDown,
  LoaderCircle,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  Authorization,
  Composer,
  channelError,
  type Access,
  type Catalog,
} from "./Composer";
import {
  save,
  type Settlement,
  errorText,
  previewError,
  type Client,
  type Model,
  type Project,
  type Artifact,
  type Message,
} from "./core";
import {
  historyOf,
  propose,
  sourceBytes,
  transition,
  markEdit,
  type Candidate,
} from "./versions";
import { executeEdit, stage, validateEdit, type EditRequest } from "./edit";
import { Mark } from "./Landscape";
import "./versions.css";

type Props = {
  project: Project;
  client: Client;
  frame: RefObject<HTMLDivElement | null>;
  refresh: () => Promise<Access | undefined>;
  catalog?: Catalog;
  channelIssue: string;
  provider?: Model;
  setProvider: (m?: Model) => void;
  busy: (lock: boolean) => void;
  previewBusy: (lock: boolean) => void;
  onHome: () => void;
  onCommit: (p: Project) => void;
  display: (a: Artifact) => void;
  versionSlot: HTMLDivElement | null;
  initialRepaired: boolean;
  initialSettling?: Settlement;
};
type Choice =
  { type: "send"; req: EditRequest } | { type: "restore" | "discard" };
function Decision({
  choice,
  cancel,
  confirm,
}: {
  choice: Choice;
  cancel: () => void;
  confirm: () => void;
}) {
  const dlg = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dlg.current;
    d?.showModal?.();
    return () => d?.close?.();
  }, []);
  const req = choice.type === "send" ? choice.req : null;
  return (
    <dialog
      className="decision"
      ref={dlg}
      aria-labelledby="decision-title"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <h2 id="decision-title">
        {req
          ? "确认发送当前版源码"
          : choice.type === "restore"
            ? "恢复上一版？"
            : "放弃这个候选？"}
      </h2>
      {req ? (
        <>
          <p>
            仅本次发送 V{historyOf(req.project).current.number}{" "}
            的标题、HTML、CSS、JavaScript
            和本轮修改对话。不会发送历史版本或预览里填写的内容。
          </p>
          <dl>
            <dt>模型</dt>
            <dd>
              {req.provider
                ? req.provider.provider +
                  " / " +
                  req.provider.model +
                  " · " +
                  req.provider.region
                : "DeepSeek / deepseek-flash"}
            </dd>
            <dt>源码</dt>
            <dd>{sourceBytes(req.project).toLocaleString()} 字节</dd>
            <dt>本轮要求</dt>
            <dd>{req.turn.at(-1)?.text}</dd>
          </dl>
          <p className="charge">
            {req.provider
              ? "个人密钥 · 费用由你承担，下一步需单次授权。"
              : "平台额度 · 候选预览成功扣本项目 1 轮，放弃不退，采用不再扣次。预算允许时，启动脚本报错可自动修复一次，届时会向同一模型发送候选及报错位置。"}
          </p>
          <p>请确认作品中没有隐私或密钥。取消后不会发送。</p>
        </>
      ) : (
        <p>
          {choice.type === "restore"
            ? "当前版将成为上一版，对话随作品一起切换。无需调用模型。"
            : "候选和本轮修改将被丢弃，当前版保持不变。已经发生的调用不退款。"}
        </p>
      )}
      <div>
        <button onClick={cancel}>取消</button>
        <button className="primary" onClick={confirm}>
          {req
            ? "同意并发送"
            : choice.type === "restore"
              ? "确认恢复"
              : "确认放弃"}
        </button>
      </div>
    </dialog>
  );
}
export function VersionPanel({
  project,
  client,
  frame,
  refresh,
  catalog,
  channelIssue,
  provider,
  setProvider,
  busy,
  previewBusy,
  onHome,
  onCommit,
  display,
  versionSlot,
  initialRepaired,
  initialSettling,
}: Props) {
  const h = historyOf(project);
  const [text, setText] = useState("");
  const [turn, setTurn] = useState<Message[]>([]);
  const [candidate, setCandidate] = useState<Candidate>();
  const [history, setHistory] = useState(false);
  const [choice, setChoice] = useState<Choice>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [pair, setPair] = useState("");
  const [proposal, setProposal] = useState("");
  const [saving, setSaving] = useState(false);
  const [repaired, setRepaired] = useState(initialRepaired);
  const [settlement, setSettlement] = useState("");
  const [notice, setNotice] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const overlay = useRef<HTMLElement | null>(null);
  const operation = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const version = showCurrent
    ? h.current
    : (candidate?.version ?? (history ? h.previous : h.current)!);
  const canEdit = catalog?.editsAvailable === true && !h.damaged;
  const writable = useRef(false);
  useLayoutEffect(() => {
    writable.current = canEdit;
    return () => {
      writable.current = false;
    };
  }, [canEdit]);
  const viewing = !!candidate || history;
  useEffect(() => {
    busy(!!candidate || saving || !!progress || !!choice);
    return () => busy(false);
  }, [busy, candidate, saving, progress, choice]);
  useLayoutEffect(() => {
    previewBusy(Boolean(progress));
    return () => previewBusy(false);
  }, [previewBusy, progress]);
  useLayoutEffect(() => {
    // 在同一帧更新标签和可操作区域，避免 V2 预览搭配 V1 标签。
    if (frame.current) {
      for (const item of Array.from(frame.current.children)) {
        if (item instanceof HTMLElement)
          item.inert =
            !!overlay.current && item !== overlay.current && !showCurrent;
      }
    }
  }, [frame, version.number, candidate, history, showCurrent]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [version.versionId, progress, turn.length, pair, error]);
  useEffect(
    () => () => {
      operation.current?.abort();
    },
    [],
  );
  function reset() {
    operation.current?.abort();
    operation.current = null;
    overlay.current?.remove();
    overlay.current = null;
    markEdit();
    setCandidate(undefined);
    setHistory(false);
    setShowCurrent(false);
    setChoice(undefined);
    setPair("");
    setProgress("");
    setError("");
    if (!history) {
      setTurn([]);
      setProposal("");
      setText("");
    }
    setNotice("");
    setSettlement("");
    setRepaired(false);
    display(project.artifact);
  }
  function toggle() {
    const target = candidate?.version ?? h.previous;
    if (!target || !overlay.current) return;
    overlay.current.hidden = !showCurrent;
    display(showCurrent ? target.artifact : project.artifact);
    setShowCurrent(!showCurrent);
  }
  async function viewHistory() {
    if (operation.current || !frame.current || !h.previous) return;
    const ctrl = (operation.current = new AbortController());
    setProgress("正在打开上一版");
    setError("");
    setNotice("");
    display(project.artifact);
    try {
      const { layer, failure } = await stage(
        frame.current,
        h.previous.artifact,
        ctrl,
      );
      ctrl.signal.throwIfAborted();
      if (failure) throw previewError(failure);
      overlay.current = layer;
      setHistory(true);
      display(h.previous.artifact);
    } catch (e) {
      if (!ctrl.signal.aborted) {
        ctrl.abort();
        operation.current = null;
        setError(errorText(e));
      }
    } finally {
      if (operation.current === ctrl || !operation.current) setProgress("");
    }
  }
  function ask(value = text) {
    if (
      !canEdit ||
      !!channelIssue ||
      operation.current ||
      viewing ||
      choice ||
      !value.trim()
    )
      return;
    const req: EditRequest = {
      project,
      provider,
      turn: [...turn, { role: "user", text: value.trim() }],
    };
    try {
      validateEdit(req);
      setError("");
      setChoice({ type: "send", req });
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function authorize(req?: EditRequest) {
    const access = await refresh();
    if (!access || typeof access.catalog.editsAvailable !== "boolean")
      throw Error("NETWORK");
    if (!access.catalog.editsAvailable || !writable.current)
      throw Error("EDITS_DISABLED");
    if (req) {
      const reason = channelError(access, req.provider, req.project);
      if (reason) throw Error(reason);
    }
  }
  async function send(req: EditRequest) {
    if (
      operation.current ||
      !frame.current ||
      project.revision !== req.project.revision ||
      provider !== req.provider
    )
      return;
    const ctrl = (operation.current = new AbortController());
    const current = () => operation.current === ctrl && !ctrl.signal.aborted;
    setProgress("正在生成候选版");
    setNotice("");
    setSettlement("");
    setProposal("");
    setError("");
    setRepaired(false);
    markEdit(project);
    display(project.artifact);
    try {
      // 确认弹窗打开后开关可能已变，发送源码前再次读取。
      await authorize(req);
      ctrl.signal.throwIfAborted();
      const result = await executeEdit(client, req, frame.current, ctrl, {
        progress: (m) => {
          if (current()) setProgress(m);
        },
        pairing: (v) => {
          if (current()) setPair(v);
        },
        settlement: (v) => {
          if (current()) setSettlement(v);
        },
        refresh,
      });
      if (!current()) return;
      setText("");
      if ("artifact" in result && result.artifact) {
        overlay.current = result.layer;
        const c = propose(project, result.artifact, req.turn, !!req.provider);
        setCandidate(c);
        setTurn([]);
        setRepaired(result.attempt === 1);
        display(result.artifact);
      } else {
        setTurn([
          ...req.turn,
          { role: "assistant", text: result.question ?? "" },
        ]);
        setProposal(result.proposal ?? "");
        operation.current = null;
        markEdit();
      }
      setProgress("");
    } catch (e) {
      if (current()) {
        ctrl.abort();
        operation.current = null;
        markEdit();
        setError(errorText(e));
        setProgress("");
        setPair("");
        setText(req.turn.at(-1)!.text);
      }
    } finally {
      refresh();
    }
  }
  async function commit() {
    if (
      !viewing ||
      showCurrent ||
      savingRef.current ||
      !overlay.current ||
      !canEdit
    )
      return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    try {
      await authorize();
      const next = transition(project, candidate);
      const layer = overlay.current;
      const preview = layer.querySelector("iframe");
      const ready = () =>
        !!preview?.isConnected &&
        layer.parentElement === frame.current &&
        layer.contains(preview);
      if (!ready()) throw Error("PREVIEW_UNAVAILABLE");
      await save(next, project.revision, ready, () => writable.current);
      // 保留活跃 iframe 在原位置，防止重载后丢失试用状态。
      // 存储交易完成后即使视图卸载，也不回滚已经提交的当前版。
      for (const child of Array.from(frame.current?.children ?? []))
        if (child !== layer) child.remove();
      overlay.current = null;
      operation.current = null;
      onCommit(next);
      display(next.artifact);
      markEdit();
      setCandidate(undefined);
      setHistory(false);
      setShowCurrent(false);
      setText("");
      setProposal("");
      setTurn([]);
      setSettlement("");
      setRepaired(false);
      setNotice(
        (history ? "已恢复" : "已采用") + " V" + historyOf(next).current.number,
      );
    } catch (e) {
      setError(
        [
          "STORE_CONFLICT",
          "PREVIEW_UNAVAILABLE",
          "EDITS_DISABLED",
          "NETWORK",
        ].includes((e as Error).message)
          ? errorText(e)
          : "保存失败，原版未变。请重试保存，不会再次调用模型。",
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }
  const shown = showCurrent
    ? "current"
    : candidate
      ? "candidate"
      : history
        ? "previous"
        : "current";
  const other = candidate?.version ?? h.previous;
  const caption =
    (shown === "current" ? "当前" : shown === "candidate" ? "候选" : "上一版") +
    " V" +
    version.number;
  const decide = () => {
    const dialog = choice;
    setChoice(undefined);
    if (dialog?.type === "send") void send(dialog.req);
    if (dialog?.type === "restore") void commit();
    if (dialog?.type === "discard") reset();
  };
  return (
    <>
      {versionSlot &&
        createPortal(
          <label className="version-switch">
            <span className="version-label" aria-hidden="true">
              {caption}
            </span>
            <ChevronDown aria-hidden="true" size={14} />
            <select
              aria-label="切换版本"
              value={shown}
              disabled={
                !other || saving || !!progress || !!turn.length || !!choice
              }
              onChange={(e) => {
                const target = e.currentTarget.value;
                if (target === shown) return;
                if (candidate) toggle();
                else if (target === "current") reset();
                else if (history) toggle();
                else void viewHistory();
              }}
            >
              <option value="current">
                当前 V{h.current.number} · {h.current.artifact.title}
              </option>
              {other && (
                <option value={candidate ? "candidate" : "previous"}>
                  {candidate ? "候选" : "上一版"} V{other.number} ·{" "}
                  {other.artifact.title}
                </option>
              )}
            </select>
          </label>,
          versionSlot,
        )}
      <div className="rev-nav">
        <button
          className="back"
          onClick={onHome}
          disabled={!!candidate || saving || !!progress}
        >
          <ArrowLeft size={16} />
          返回首页
        </button>
      </div>
      <div className="conversation" ref={log}>
        {version.truncated && <small>仅保留最近 20 轮对话</small>}
        {[...version.messages, ...(viewing ? [] : turn)].map((m, i) => (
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
        {!viewing && !progress && (
          <div className="save">
            <Check size={16} />
            {notice || "已保存在此浏览器"}
            {initialSettling === "pending" && " · 额度待确认"}
            {initialSettling === "expired" && " · 预占已到期，本轮未扣次"}
            {initialSettling === "unknown" && " · 无法确认是否扣次"}
          </div>
        )}
        {repaired && !history && (
          <div className="state">启动错误已修复 · 1 次</div>
        )}
        {progress && !pair && (
          <div role="status" className="state">
            <LoaderCircle className="spin" size={16} />
            {progress}
          </div>
        )}
        {pair && <Authorization pair={pair} catalog={catalog} />}
      </div>
      {turn.length > 0 && !progress && !viewing && (
        <button className="back" onClick={reset}>
          结束本轮修改
        </button>
      )}
      {error && (
        <div role="alert" className="error">
          <TriangleAlert size={16} />
          {error}
        </div>
      )}
      {progress ? (
        <button className="back" onClick={reset}>
          <X size={15} />
          取消操作
        </button>
      ) : viewing ? (
        <div className="rev-actions">
          <button disabled={saving} className="compare" onClick={toggle}>
            <span>
              {showCurrent
                ? "查看" + (candidate ? "候选版" : "上一版")
                : "对照当前版"}{" "}
              V
              {showCurrent
                ? (candidate?.version.number ?? h.previous?.number)
                : h.current.number}
            </span>
            <ChevronRight size={16} />
          </button>
          <p>
            {history
              ? "只读历史 · 恢复后可继续修改"
              : candidate?.personal
                ? "临时候选 · 个人模型已调用"
                : settlement === "confirmed"
                  ? "预览已扣 1 轮 · 放弃不退"
                  : settlement === "expired"
                    ? "预占已到期，本轮未扣次"
                    : settlement === "unknown"
                      ? "临时候选 · 暂无法确认是否扣次"
                      : "临时候选 · 额度待确认"}
          </p>
          {!canEdit && !h.damaged && (
            <button className="back" onClick={() => void refresh()}>
              当前只读，刷新状态
            </button>
          )}
          <div>
            <button
              className="back"
              disabled={saving}
              onClick={() =>
                history ? reset() : setChoice({ type: "discard" })
              }
            >
              {history ? "关闭历史" : "放弃候选"}
            </button>
            <button
              className="primary"
              disabled={showCurrent || saving || !canEdit}
              onClick={() =>
                history ? setChoice({ type: "restore" }) : void commit()
              }
            >
              {saving ? "保存中…" : history ? "恢复此版" : "采用此版"}
            </button>
          </div>
        </div>
      ) : (
        <>
          {!canEdit && !h.damaged && (
            <p className="notice">
              {catalog?.editsAvailable === false
                ? "当前服务尚未开放改版。"
                : "暂无法确认改版状态，当前仅可查看。"}
              <button className="back" onClick={() => void refresh()}>
                刷新状态
              </button>
            </p>
          )}
          {h.damaged && (
            <p className="notice">上一版损坏，当前作品仅可查看。</p>
          )}
          {canEdit && (
            <>
              {proposal && (
                <button
                  className="back"
                  onClick={() => ask("接受本地版本：" + proposal)}
                >
                  接受此范围
                </button>
              )}
              {channelIssue && (
                <p className="notice">{errorText(Error(channelIssue))}</p>
              )}
              <Composer
                canStart={!channelIssue}
                edit
                text={text}
                setText={setText}
                provider={provider}
                setProvider={setProvider}
                catalog={catalog}
                submit={() => ask()}
              />
            </>
          )}
          <button className="back" onClick={onHome}>
            <Sparkles size={16} />
            创建其他作品
          </button>
        </>
      )}
      {choice && (
        <Decision
          choice={choice}
          cancel={() => setChoice(undefined)}
          confirm={decide}
        />
      )}
    </>
  );
}
