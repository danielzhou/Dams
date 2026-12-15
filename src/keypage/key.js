const el = (id) => document.getElementById(id);
let token = "";
let expiry;
let generation = 0;
let fixture = false;
function clearPage() {
  generation++;
  token = "";
  el("workspace-box").hidden = true;
  el("workspace").value = "";
  el("destination").textContent = "";
  el("code").value = el("secret").value = el("prompt").textContent = "";
  el("second").hidden = true;
  clearTimeout(expiry);
}
function revoke() {
  const current = token;
  clearPage();
  if (current)
    void fetch("/revoke", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + current,
      },
      body: "{}",
    }).catch(() => {});
}
window.addEventListener("pagehide", revoke);
el("clear").onclick = () => {
  revoke();
  el("first").hidden = true;
  el("status").textContent =
    "页面已清空，可关闭此页。已发送的调用可能仍会计费。";
};
async function send(path, body, extra = {}) {
  const r = await fetch(path, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...extra },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(110000),
  });
  if (!r.ok) throw Error();
  return r.json();
}
el("pair").onclick = async () => {
  el("pair").disabled = true;
  try {
    const rev = generation;
    const start = performance.now();
    const g = await send("/pair", { code: el("code").value.trim() });
    if (rev !== generation) return;
    clearPage();
    el("first").hidden = true;
    el("second").hidden = false;
    token = g.token;
    el("provider").textContent = g.model.model + " · " + g.model.region;
    fixture = g.fixture;
    el("destination").textContent = g.host;
    if (g.model.provider === "qwen") {
      el("workspace-box").hidden = false;
      el("workspace").value = g.host.split(".")[0];
      el("workspace").oninput = () => {
        const id = el("workspace").value;
        el("destination").textContent = /^llm-[a-z0-9]{3,50}$/.test(id)
          ? id + ".cn-beijing.maas.aliyuncs.com"
          : "请核对工作空间 ID";
      };
    }
    el("prompt").textContent =
      (g.baseVersionId
        ? "改版 · 当前源码 " +
          g.sourceBytes +
          " 字节 · 基准 " +
          g.baseVersionId.slice(0, 8) +
          "\n"
        : "") + g.messages.map((m) => m.text).join("\n");
    el("status").textContent = g.fixture ? "测试模式，仅可使用合成密钥。" : "";
    expiry = setTimeout(
      () => {
        clearPage();
        el("status").textContent = "配对已超时，请重新发起。";
      },
      Math.max(0, g.remainingMs - (performance.now() - start)),
    );
  } catch {
    el("status").textContent = "配对失败，请核对配对码或重新发起。";
  } finally {
    el("pair").disabled = false;
  }
};
el("invoke").onclick = async () => {
  if (fixture && !/^[a-f0-9-]{36}$/.test(el("secret").value)) {
    el("status").textContent = "本地测试只接受随机 UUID，请勿填写真实密钥。";
    return;
  }
  const workspace = el("workspace").value;
  if (!el("workspace-box").hidden && !/^llm-[a-z0-9]{3,50}$/.test(workspace)) {
    el("status").textContent = "请检查工作空间。";
    return;
  }
  if (!token || !/^[!-~]{12,512}$/.test(el("secret").value)) {
    el("status").textContent = "请检查密钥格式。";
    return;
  }
  const result = send(
    "/invoke",
    {},
    {
      Authorization: "Bearer " + token,
      "X-Provider-Key": el("secret").value,
      ...(workspace ? { "X-Qwen-Workspace": workspace } : {}),
    },
  );
  clearPage();
  el("status").textContent = "已发送，请勿重复调用。";
  try {
    await result;
    el("status").textContent = "已完成，请返回 Dams 查看作品。";
  } catch {
    el("status").textContent = "未确认成功，请返回工作区查看。没有自动重试。";
  }
};
