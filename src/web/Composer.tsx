import { useState, type RefObject } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Sparkles,
} from "lucide-react";
import { projectUsage, type Project, type Model, type Quota } from "./core";
export type Catalog = {
  models: Model[] | null;
  keyOrigin: string;
  fixture: boolean;
  editsAvailable?: boolean;
};
export type Access = { quota: Quota; catalog: Catalog };
export function channelError(
  access?: Access,
  provider?: Model,
  project?: Project,
) {
  if (!access) return "NETWORK";
  if (provider)
    return access.catalog.models?.some(
      (m) => m.provider === provider.provider && m.model === provider.model,
    )
      ? ""
      : "PROVIDER_DISABLED";
  if (!access.quota.platformAvailable) return "SERVICE_UNAVAILABLE";
  const usage = projectUsage(access.quota, project);
  if (usage) return usage.available > 0 ? "" : "ROUND_LIMIT";
  return access.quota.available > 0 ? "" : "PROJECT_LIMIT";
}
type Props = {
  home?: boolean;
  edit?: boolean;
  editor?: RefObject<HTMLTextAreaElement | null>;
  text: string;
  setText: (v: string) => void;
  provider?: Model;
  setProvider: (m?: Model) => void;
  catalog?: Catalog;
  canStart?: boolean;
  loading?: boolean;
  submit: () => void;
};
export function Composer({
  home,
  edit,
  editor,
  text,
  setText,
  provider,
  setProvider,
  catalog,
  canStart = true,
  loading = false,
  submit,
}: Props) {
  const [menu, setMenu] = useState(false);
  return (
    <div className={"composer " + (home ? "wide" : "")}>
      <textarea
        aria-label="描述你的想法"
        value={text}
        ref={editor}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          home
            ? "描述你的想法，例如「做一个可以筛选作品的摄影网站」"
            : edit
              ? "描述想改的地方，例如「增加周三晚场」"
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
          {home ? "开始创建" : edit ? "修改" : "发送"}
          <ArrowUp size={18} />
        </button>
      </div>
    </div>
  );
}
export function Authorization({
  pair,
  catalog,
}: {
  pair: string;
  catalog?: Catalog;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="author">
      <KeyRound size={19} />
      <h3>单次模型授权</h3>
      <p>请将配对码粘贴至独立授权页。仅在该页面输入个人密钥，费用由你承担。</p>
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
      <a href={catalog?.keyOrigin} target="_blank" rel="noopener noreferrer">
        打开授权页 <ArrowUpRight size={16} />
      </a>
    </div>
  );
}
