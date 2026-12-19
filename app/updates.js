/* Automatic updates when the app opens: a new build installs in the background; it is
 * applied at once in «صوري», and deferred (with a banner) while studio or tracing is open. */

export function decideUpdate(screen) {
  return screen === "library" ? "reload" : "banner";
}

export function watchForUpdates({
  registration, serviceWorker, getScreen, onScreenChange, onBanner, onUpdating, reload, fetchVersion,
}) {
  let pending = null;
  let applying = false;
  let reloaded = false;

  serviceWorker.addEventListener("controllerchange", () => {
    if (!applying || reloaded) return;
    reloaded = true;
    reload();
  });

  async function apply() {
    if (!pending || applying) return;
    applying = true;
    let version = "";
    try { version = await fetchVersion(); } catch (_) { /* offline mid-update: show without number */ }
    onUpdating(version);
    pending.postMessage({ type: "SKIP_WAITING" });
  }

  function found(worker) {
    // With no controller this is the very first install, not an update.
    if (!worker || !serviceWorker.controller || pending === worker) return;
    pending = worker;
    if (decideUpdate(getScreen()) === "reload") apply();
    else onBanner();
  }

  function track(worker) {
    if (!worker) return;
    if (worker.state === "installed") { found(worker); return; }
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed") found(registration.waiting || worker);
    });
  }

  registration.addEventListener("updatefound", () => track(registration.installing));
  onScreenChange((name) => { if (pending && name === "library") apply(); });
  Promise.resolve().then(() => found(registration.waiting));

  return {
    apply,
    check: () => registration.update().catch(() => {}),
    hasPending: () => !!pending,
  };
}
