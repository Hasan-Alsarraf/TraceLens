/* Strings for the phone app, built from i18n/ar.json and i18n/en.json into strings.json. */
const LANG_KEY = "tracelens.lang";
let strings = { ar: {}, en: {} };
let lang = readLang();
const listeners = new Set();

function readLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    return saved === "en" ? "en" : "ar";
  } catch (_) {
    return "ar";
  }
}

export async function loadStrings() {
  const res = await fetch(new URL("../strings.json", import.meta.url));
  strings = await res.json();
}

/** Tests and the worker-free parts can inject strings directly. */
export function setStrings(data) {
  strings = data;
}

export function t(key, args) {
  let text = (strings[lang] || {})[key] ?? (strings.ar || {})[key] ?? key;
  if (args) for (const [k, v] of Object.entries(args)) text = text.split("{" + k + "}").join(String(v));
  return text;
}

export const getLang = () => lang;

export function setLang(next) {
  lang = next === "en" ? "en" : "ar";
  try { localStorage.setItem(LANG_KEY, lang); } catch (_) { /* private mode */ }
  applyStrings();
  listeners.forEach((fn) => fn(lang));
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function applyStrings(root = document) {
  if (root === document) {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }
  root.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
    el.setAttribute("aria-label", el.title);
  });
}
