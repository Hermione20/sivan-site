/**
 * EncryptedContent 客户端解锁运行时。
 *
 * 构建期由 EncryptedContent.astro 把正文加密为 AES-256-GCM 载荷
 * （src/lib/kit/protected-content.ts），这里负责：读取载荷 → PBKDF2 派生密钥
 * → GCM 解密 → 注入正文。密码只在内存中停留，不写 storage / URL / 日志。
 *
 * 幂等：每个解锁门只绑定一次；astro:page-load 重复调用安全。
 */

import {
  decryptProtectedContent,
  parseProtectedPayload,
  type ProtectedPayload,
} from "./protected-content";

const ROOT_SELECTOR = ".folio-encrypted[data-folio-encrypted]";

function showError(error: HTMLElement | null): void {
  if (error) error.hidden = false;
}

function hideError(error: HTMLElement | null): void {
  if (error) error.hidden = true;
}

function bind(root: HTMLElement): void {
  if (root.dataset.folioEncryptedBound === "1") return;

  const payloadEl = root.querySelector<HTMLScriptElement>("script[data-folio-encrypted-payload]");
  const form = root.querySelector<HTMLFormElement>("[data-folio-encrypted-form]");
  const input = root.querySelector<HTMLInputElement>("[data-folio-encrypted-input]");
  const gate = root.querySelector<HTMLElement>("[data-folio-encrypted-gate]");
  const content = root.querySelector<HTMLElement>("[data-folio-encrypted-content]");
  const error = root.querySelector<HTMLElement>("[data-folio-encrypted-error]");
  const toggle = root.querySelector<HTMLButtonElement>("[data-folio-encrypted-toggle]");
  const submit = root.querySelector<HTMLButtonElement>(".folio-encrypted-submit");
  if (!payloadEl || !form || !input || !content) return;

  let payload: ProtectedPayload;
  try {
    payload = parseProtectedPayload(JSON.parse(payloadEl.textContent ?? ""));
  } catch {
    // 载荷被篡改 / 版本降级：门保持锁定，不泄露细节
    showError(error);
    return;
  }

  root.dataset.folioEncryptedBound = "1";
  const scope = root.dataset.folioEncryptedScope ?? payload.scope;

  toggle?.addEventListener("click", () => {
    const reveal = input.type === "password";
    input.type = reveal ? "text" : "password";
    toggle.setAttribute("aria-pressed", reveal ? "true" : "false");
    toggle.setAttribute(
      "aria-label",
      (reveal ? toggle.dataset.folioEncryptedLabelHide : toggle.dataset.folioEncryptedLabelShow) ??
        ""
    );
    input.focus();
  });

  const unlock = async (): Promise<void> => {
    const password = input.value;
    if (!password) {
      showError(error);
      input.focus();
      return;
    }
    hideError(error);
    if (submit) submit.disabled = true;
    try {
      const html = await decryptProtectedContent(payload, password, scope);
      content.innerHTML = html;
      content.hidden = false;
      gate?.remove();
      document.documentElement.classList.add("content-unlocked");
      document.dispatchEvent(new CustomEvent("folio:content-unlocked", { detail: { scope } }));
      document.dispatchEvent(
        new CustomEvent("folio:container-reveal", { detail: { container: content } })
      );
      scrollToHash();
    } catch {
      showError(error);
      input.value = "";
      input.focus();
    } finally {
      if (submit) submit.disabled = false;
    }
  };

  form.addEventListener("submit", event => {
    event.preventDefault();
    void unlock();
  });
}

/** 深链锚点在解密前不存在：注入正文后补一次定位。 */
function scrollToHash(): void {
  const raw = location.hash.slice(1);
  if (!raw) return;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    /* 非法百分号编码：按原样查 */
  }
  document.getElementById(id)?.scrollIntoView();
}

/** 扫描并绑定尚未初始化的解锁门；可重复调用（视图过渡后重新扫描）。 */
export function initEncrypted(scope: ParentNode = document): void {
  for (const root of scope.querySelectorAll<HTMLElement>(ROOT_SELECTOR)) bind(root);
}
