import { digest, type Artifact, type Failure } from "./core";

// 固定引导程序运行在不具备同源权限的页面中。生成内容只通过专用端口下发。
function bootstrap() {
  const nonce = (document.currentScript as HTMLScriptElement).nonce;
  document.currentScript?.remove();
  window.addEventListener("message", function open(event) {
    if (event.source !== parent || !event.ports[0]) return;
    window.removeEventListener("message", open);
    const port = event.ports[0];
    const send = port.postMessage.bind(port);
    let stopped = false;
    function fail(category = "RuntimeError", line = 0, column = 0) {
      if (stopped) return;
      stopped = true;
      send({ category, line, column });
    }
    window.addEventListener("error", (e) =>
      fail(e.error?.name || "RuntimeError", e.lineno, e.colno),
    );
    window.addEventListener("unhandledrejection", () => fail());
    document.addEventListener("securitypolicyviolation", () =>
      fail("PolicyError"),
    );
    document.addEventListener("submit", (e) => e.preventDefault(), true);
    document.addEventListener(
      "click",
      (e) => {
        if (e.target instanceof Element && e.target.closest("a"))
          e.preventDefault();
      },
      true,
    );
    const a = event.data;
    const style = document.createElement("style");
    style.textContent = a.css;
    document.head.append(style);
    const fragment = document.createElement("template");
    fragment.innerHTML = a.html;
    if (
      fragment.content.querySelector(
        "script,meta,link,base,iframe,object,embed,svg,math,template,input[type=password]",
      )
    ) {
      fail("PolicyError");
      return;
    }
    document.body.append(fragment.content);
    const script = document.createElement("script");
    script.nonce = nonce;
    script.textContent = a.js;
    document.body.append(script);
    script.remove();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (stopped) return;
        // 只认可见内容本身。容器有面积、后代全透明时不能触发保存和扣额。
        const real = Array.from(document.body.querySelectorAll("*")).some(
          (node) => {
            if (
              !(node instanceof HTMLElement) ||
              !node.checkVisibility({
                opacityProperty: true,
                visibilityProperty: true,
              })
            )
              return false;
            const rect = node.getBoundingClientRect();
            if (
              rect.width <= 0 ||
              rect.height <= 0 ||
              rect.right <= 0 ||
              rect.bottom <= 0 ||
              rect.left >= innerWidth ||
              rect.top >= innerHeight
            )
              return false;
            return (
              node.matches("button,input,select,textarea") ||
              Array.from(node.childNodes).some(
                (child) =>
                  child.nodeType === Node.TEXT_NODE &&
                  child.textContent?.trim(),
              )
            );
          },
        );
        if (real) send({ ready: true });
        else fail("Empty");
      }),
    );
  });
}
export async function mount(
  container: HTMLElement,
  a: Artifact,
  signal: AbortSignal,
): Promise<Failure | null> {
  if (a.formatVersion !== 1 || (await digest(a)) !== a.sha256)
    throw Error("INVALID_ARTIFACT");
  if (signal.aborted) throw Error("CANCELLED");
  return new Promise((resolve, reject) => {
    const nonce = crypto.randomUUID();
    const frame = document.createElement("iframe");
    const channel = new MessageChannel();
    frame.title = "作品预览";
    frame.sandbox.add("allow-scripts");
    frame.referrerPolicy = "no-referrer";
    const policy =
      "default-src 'none'; connect-src 'none'; worker-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-" +
      nonce +
      "'";
    let sent = false,
      settled = false,
      ready = false;
    // Browsers may suspend animation frames while hidden. Only visible time
    // counts towards startup. The server independently expires reservations.
    let remaining = 5000;
    let visibleSince: number | undefined;
    let timer: number | undefined;
    function cleanup() {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      signal.removeEventListener("abort", cancel);
      channel.port1.close();
    }
    function finish(failure: Failure | null) {
      if (settled) return;
      settled = true;
      cleanup();
      if (failure) frame.remove();
      resolve(failure);
    }
    function cancel() {
      if (settled) return;
      settled = true;
      cleanup();
      frame.remove();
      reject(Error("CANCELLED"));
    }
    function resume() {
      if (settled) return;
      window.clearTimeout(timer);
      const now = performance.now();
      if (visibleSince !== undefined) remaining -= now - visibleSince;
      visibleSince = undefined;
      if (document.hidden) return;
      if (ready) {
        finish(null);
        return;
      }
      if (remaining <= 0) {
        finish({ category: "Timeout", line: 0, column: 0 });
        return;
      }
      visibleSince = now;
      timer = window.setTimeout(resume, remaining);
      if (!frame.isConnected) container.replaceChildren(frame);
    }
    document.addEventListener("visibilitychange", resume);
    signal.addEventListener("abort", cancel, { once: true });
    channel.port1.onmessage = (e) => {
      if (!frame.isConnected || signal.aborted || settled) return;
      if (e.data?.ready === true) {
        ready = true;
        resume();
        return;
      }
      const { category, line, column } = e.data;
      finish({
        category: typeof category === "string" ? category : "RuntimeError",
        line: Number.isInteger(line) ? line : 0,
        column: Number.isInteger(column) ? column : 0,
      });
    };
    frame.onload = () => {
      if (sent) {
        frame.remove();
        finish({ category: "Navigation", line: 0, column: 0 });
        return;
      }
      if (settled) return;
      sent = true;
      frame.contentWindow?.postMessage(
        { html: a.html, css: a.css, js: a.js },
        "*",
        [channel.port2],
      );
    };
    frame.srcdoc =
      '<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '"><style>body{margin:0;font-family:system-ui,sans-serif}*{box-sizing:border-box}</style></head><body><script nonce="' +
      nonce +
      '">(' +
      bootstrap.toString() +
      ")()<\/script></body></html>";
    resume();
  });
}
