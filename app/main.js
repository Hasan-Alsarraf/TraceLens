/* TraceLens phone app entry point. */
import { loadStrings, applyStrings, t, getLang, setLang, onLangChange } from "./i18n.js";
import { showScreen, currentScreen, onScreenChange } from "./router.js";
import { createLibrary, indexedDbBackend, memoryBackend } from "./storage.js";
import { mountLibraryScreen } from "./library-screen.js";
import { mountStudioScreen } from "./studio-screen.js";
import { mountTraceScreen } from "./trace-screen.js";
import { createSketchClient } from "./sketch-client.js";
import { watchForUpdates } from "./updates.js";
import { showToast } from "./ui.js";

const $ = (id) => document.getElementById(id);
const VERSION_URL = new URL("../version.json", import.meta.url);
let version = "";

function renderCredit() {
  $("versionCredit").textContent = version ? t("webapp.version_credit", { version }) : "";
}

/** latest=false: the version now running (from the offline cache); true: newest published. */
async function fetchVersion(latest = false) {
  const url = new URL(VERSION_URL);
  if (latest) url.searchParams.set("latest", "1");
  const res = await fetch(url, { cache: latest ? "no-store" : "default" });
  return (await res.json()).version || "";
}

async function setupUpdates() {
  if (!("serviceWorker" in navigator)) return;
  let registration;
  try {
    registration = await navigator.serviceWorker.register(new URL("../sw.js", import.meta.url));
  } catch (err) {
    console.warn("sw", err);
    return;
  }
  const banner = $("updateBanner");
  const watcher = watchForUpdates({
    registration,
    serviceWorker: navigator.serviceWorker,
    getScreen: currentScreen,
    onScreenChange,
    onBanner: () => { banner.hidden = false; },
    onUpdating: (next) => {
      banner.hidden = true;
      showToast("webapp.updating", { version: next || "" }, { sticky: true });
    },
    reload: () => location.reload(),
    fetchVersion: () => fetchVersion(true),
  });
  $("updateNowBtn").addEventListener("click", () => watcher.apply());
  $("updateLaterBtn").addEventListener("click", () => { banner.hidden = true; });
  // Opening the app again from the background counts as opening it: look for a new build.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") watcher.check();
  });
}

async function boot() {
  try {
    await loadStrings();
  } catch (err) {
    console.error("strings", err);
  }
  applyStrings();
  onLangChange(renderCredit);
  $("langBtn").addEventListener("click", () => setLang(getLang() === "ar" ? "en" : "ar"));
  try {
    version = await fetchVersion();
  } catch (_) {
    version = "";
  }
  renderCredit();
  let backend;
  try {
    backend = await indexedDbBackend();
  } catch (err) {
    console.error("indexedDB", err);
    backend = memoryBackend();
    showToast("webapp.storage_unavailable", null, { error: true });
  }
  const lib = createLibrary(backend);
  const client = createSketchClient();
  mountLibraryScreen(lib);
  mountStudioScreen(lib, client);
  mountTraceScreen(lib, client);
  await showScreen("library");
  setupUpdates();
}

boot();
