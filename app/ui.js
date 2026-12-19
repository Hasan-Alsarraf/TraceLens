/* Small shared UI helpers: a toast for messages and a busy indicator. */
import { t } from "./i18n.js";

let toastTimer = 0;

export function showToast(key, args, { error = false, sticky = false } = {}) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = t(key, args);
  el.classList.toggle("error", error);
  el.hidden = false;
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = setTimeout(() => { el.hidden = true; }, error ? 6000 : 3000);
}

export function hideToast() {
  const el = document.getElementById("toast");
  if (el) el.hidden = true;
}
