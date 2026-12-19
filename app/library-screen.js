/* «صوري»: the picture library. Tap a picture to trace it; "Edit lines" opens the studio. */
import { t, onLangChange, applyStrings } from "./i18n.js";
import { registerScreen, showScreen } from "./router.js";
import { importPicture, UnreadableImageError } from "./importer.js";
import { StorageFullError } from "./storage.js";
import { showToast, hideToast } from "./ui.js";

const HINT_KEY = "tracelens.installHintClosed";

/** Running from the Home Screen icon (iOS sets navigator.standalone). */
export function isInstalled() {
  return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
}

function setupInstallHint() {
  const hint = document.getElementById("installHint");
  let closed = false;
  try { closed = localStorage.getItem(HINT_KEY) === "1"; } catch (_) { /* private mode */ }
  hint.hidden = closed || isInstalled();
  document.getElementById("installHintClose").addEventListener("click", () => {
    hint.hidden = true;
    try { localStorage.setItem(HINT_KEY, "1"); } catch (_) { /* private mode */ }
  });
}

export function mountLibraryScreen(lib) {
  const grid = document.getElementById("pictureGrid");
  const empty = document.getElementById("libraryEmpty");
  const input = document.getElementById("fileInput");
  const pickBtn = document.getElementById("pickBtn");
  let urls = [];
  let busy = false;
  let askedPersist = false;

  function releaseUrls() {
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
  }

  function card(picture) {
    const item = document.createElement("article");
    item.className = "card";
    item.dataset.id = picture.id;

    const open = document.createElement("button");
    open.type = "button";
    open.className = "card-open";
    open.setAttribute("aria-label", picture.name);
    const img = document.createElement("img");
    const url = URL.createObjectURL(picture.thumb);
    urls.push(url);
    img.src = url;
    img.alt = "";
    open.append(img);
    open.addEventListener("click", () => showScreen("trace", { id: picture.id }));

    const name = document.createElement("p");
    name.className = "card-name";
    name.textContent = picture.name;

    const actions = document.createElement("div");
    actions.className = "card-actions";
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "card-edit";
    edit.textContent = t("webapp.edit_lines");
    edit.addEventListener("click", () => showScreen("studio", { id: picture.id }));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "card-delete danger";
    del.textContent = "🗑";
    del.title = t("webapp.delete");
    del.setAttribute("aria-label", del.title);
    del.addEventListener("click", async () => {
      if (!window.confirm(t("webapp.confirm_delete", { name: picture.name }))) return;
      await lib.deletePicture(picture.id);
      await refresh();
    });
    actions.append(edit, del);

    item.append(open, name, actions);
    return item;
  }

  async function refresh() {
    const pictures = await lib.listPictures();
    releaseUrls();
    grid.replaceChildren(...pictures.map(card));
    empty.hidden = pictures.length > 0;
  }

  async function handleFile(file) {
    if (!file || busy) return;
    busy = true;
    pickBtn.disabled = true;
    showToast("webapp.loading", null, { sticky: true });
    try {
      const picture = await importPicture(file);
      const id = await lib.addPicture(picture);
      if (!askedPersist && navigator.storage && navigator.storage.persist) {
        askedPersist = true;
        navigator.storage.persist().catch(() => {});
      }
      hideToast();
      await showScreen("studio", { id, fresh: true });
    } catch (err) {
      if (err instanceof UnreadableImageError) showToast("webapp.unreadable", null, { error: true });
      else if (err instanceof StorageFullError) showToast("webapp.storage_full", null, { error: true });
      else { console.error(err); showToast("webapp.unexpected_error", null, { error: true }); }
    } finally {
      busy = false;
      pickBtn.disabled = false;
      input.value = "";
    }
  }

  setupInstallHint();
  const helpDialog = document.getElementById("helpDialog");
  document.getElementById("helpBtn").addEventListener("click", () => {
    if (helpDialog.showModal) helpDialog.showModal(); else helpDialog.setAttribute("open", "");
  });
  pickBtn.addEventListener("click", () => input.click());
  input.addEventListener("change", () => handleFile(input.files && input.files[0]));
  onLangChange(() => { if (!document.getElementById("screen-library").hidden) refresh(); });

  registerScreen("library", {
    enter: async () => {
      applyStrings(document.getElementById("screen-library"));
      await refresh();
    },
  });

  return { refresh, handleFile };
}
