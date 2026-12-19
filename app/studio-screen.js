/* Studio: turn the picture into lines (pencil / sharp edges / high contrast) and pick the
 * four-step mode. Conversion runs in a Web Worker; results are previewed here. */
import { applyStrings } from "./i18n.js";
import { registerScreen, showScreen } from "./router.js";
import { createSketchClient, SupersededError } from "./sketch-client.js";
import { StorageFullError } from "./storage.js";
import { showToast } from "./ui.js";
import {
  workingRgba, grayToCanvas, grayToPngBlob, blobToGray, drawContained, paintGray, releaseCanvas,
} from "./image-utils.js";

const DEBOUNCE_MS = 150;
const SLIDERS = ["detail", "threshold", "brightness", "contrast"];

function rgbaToCanvas(rgba) {
  const canvas = document.createElement("canvas");
  canvas.width = rgba.width;
  canvas.height = rgba.height;
  canvas.getContext("2d").putImageData(new ImageData(rgba.data, rgba.width, rgba.height), 0, 0);
  return canvas;
}

/** The four stages side by side (2 x 2) on white paper, numbered. */
function stagesComposite(grays) {
  const { width: w, height: h } = grays[0];
  const gap = Math.round(Math.max(w, h) * 0.03);
  const canvas = document.createElement("canvas");
  canvas.width = w * 2 + gap;
  canvas.height = h * 2 + gap;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  grays.forEach((gray, i) => {
    const x = (i % 2) * (w + gap);
    const y = Math.floor(i / 2) * (h + gap);
    const stage = grayToCanvas(gray);
    ctx.drawImage(stage, x, y);
    releaseCanvas(stage);
    const r = Math.round(Math.max(w, h) * 0.05);
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(x + r * 1.4, y + r * 1.4, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#04202e";
    ctx.font = `bold ${Math.round(r * 1.2)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(i + 1), x + r * 1.4, y + r * 1.45);
  });
  return canvas;
}

export function mountStudioScreen(lib, client = createSketchClient()) {
  const $ = (id) => document.getElementById(id);
  const section = $("screen-studio");
  const preview = $("studioPreview");
  const busyEl = $("studioBusy");
  const modeButtons = [...section.querySelectorAll("#modeGroup button")];

  let session = 0;
  let id = null;
  let rgba = null;
  let originalCanvas = null;
  let studio = null;
  let stepsEnabled = false;
  let storedStages = null; // Blob[] already saved for this picture
  let stepGrays = null;
  let lastGray = null;
  let showOriginal = false;
  let onPaper = false;
  let timer = 0;
  let busyCount = 0;
  const scratch = document.createElement("canvas"); // reused for every lines preview
  let composite = null; // the 2 x 2 stages picture, built once per set of stages
  let compositeOf = null;

  const setBusy = (delta) => {
    busyCount = Math.max(0, busyCount + delta);
    busyEl.hidden = busyCount === 0;
  };

  function syncControls() {
    modeButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === studio.mode)));
    for (const name of SLIDERS) {
      $(name).value = String(studio[name]);
      $(name + "Value").textContent = String(studio[name]);
    }
    $("invert").checked = !!studio.invert;
    $("stepsMode").checked = stepsEnabled;
    // Four-step mode uses fixed settings, exactly as on the desktop.
    const locked = stepsEnabled;
    modeButtons.forEach((b) => { b.disabled = locked; });
    SLIDERS.forEach((name) => { $(name).disabled = locked; });
    $("invert").disabled = locked;
    $("viewOriginalBtn").setAttribute("aria-pressed", String(showOriginal));
    $("paperBtn").setAttribute("aria-pressed", String(onPaper));
    $("paperBtn").disabled = showOriginal || stepsEnabled;
  }

  function draw() {
    if (section.hidden) return;
    if (showOriginal && originalCanvas) drawContained(preview, originalCanvas);
    else if (stepsEnabled && stepGrays) {
      if (compositeOf !== stepGrays) {
        releaseCanvas(composite);
        composite = stagesComposite(stepGrays);
        compositeOf = stepGrays;
      }
      drawContained(preview, composite);
    } else if (lastGray) drawContained(preview, paintGray(scratch, lastGray, { paper: onPaper }));
    else drawContained(preview, null);
  }

  async function convert() {
    const mine = session;
    if (!rgba) return;
    setBusy(1);
    try {
      if (stepsEnabled) {
        if (!stepGrays) {
          const grays = await client.steps(rgba);
          if (mine === session) stepGrays = grays;
        }
      } else {
        const gray = await client.sketch(rgba, studio);
        if (mine === session) lastGray = gray;
      }
      if (mine === session) draw();
    } catch (err) {
      if (!(err instanceof SupersededError)) {
        console.error(err);
        showToast("webapp.unexpected_error", null, { error: true });
      }
    } finally {
      setBusy(-1);
    }
  }

  function schedule(delay = DEBOUNCE_MS) {
    clearTimeout(timer);
    timer = setTimeout(convert, delay);
  }

  modeButtons.forEach((button) => button.addEventListener("click", () => {
    studio.mode = button.dataset.mode;
    syncControls();
    schedule(0);
  }));
  for (const name of SLIDERS) {
    $(name).addEventListener("input", () => {
      studio[name] = Number($(name).value);
      $(name + "Value").textContent = String(studio[name]);
      schedule();
    });
  }
  $("invert").addEventListener("change", () => {
    studio.invert = $("invert").checked;
    schedule(0);
  });
  $("stepsMode").addEventListener("change", () => {
    stepsEnabled = $("stepsMode").checked;
    if (!stepsEnabled) {
      // Turning the mode off drops the saved stages; turning it on again recomputes them.
      stepGrays = null;
      storedStages = null;
    }
    syncControls();
    schedule(0);
  });
  $("viewOriginalBtn").addEventListener("click", () => {
    showOriginal = !showOriginal;
    syncControls();
    draw();
  });
  $("paperBtn").addEventListener("click", () => {
    onPaper = !onPaper;
    syncControls();
    draw();
  });
  $("studioBack").addEventListener("click", () => showScreen("library"));
  window.addEventListener("resize", () => draw());

  $("startTraceBtn").addEventListener("click", async () => {
    if (!id || !rgba) return;
    const button = $("startTraceBtn");
    button.disabled = true;
    setBusy(1);
    try {
      await lib.saveStudio(id, studio);
      if (stepsEnabled) {
        if (!storedStages) {
          const grays = stepGrays || await client.steps(rgba);
          stepGrays = grays;
          storedStages = await Promise.all(grays.map(grayToPngBlob));
        }
        await lib.saveSteps(id, { enabled: true, stages: storedStages });
      } else {
        await lib.saveSteps(id, { enabled: false, stages: null });
      }
      await showScreen("trace", { id });
    } catch (err) {
      if (err instanceof StorageFullError) showToast("webapp.storage_full", null, { error: true });
      else if (!(err instanceof SupersededError)) {
        console.error(err);
        showToast("webapp.unexpected_error", null, { error: true });
      }
    } finally {
      button.disabled = false;
      setBusy(-1);
    }
  });

  registerScreen("studio", {
    async enter(params) {
      session += 1;
      const mine = session;
      applyStrings(section);
      id = params.id;
      lastGray = null;
      stepGrays = null;
      showOriginal = false;
      const [picture, settings] = await Promise.all([lib.getPicture(id), lib.getSettings(id)]);
      if (!picture) {
        await showScreen("library");
        return;
      }
      studio = { ...settings.studio };
      stepsEnabled = !!settings.steps.enabled;
      storedStages = settings.steps.enabled ? settings.steps.stages : null;
      syncControls();
      drawContained(preview, null);
      setBusy(1);
      try {
        const pixels = await workingRgba(picture.original);
        if (mine !== session) return;
        rgba = pixels;
        originalCanvas = rgbaToCanvas(pixels);
        if (stepsEnabled && storedStages) stepGrays = await Promise.all(storedStages.map(blobToGray));
      } catch (err) {
        console.error(err);
        showToast("webapp.unreadable", null, { error: true });
        return;
      } finally {
        setBusy(-1);
      }
      if (mine === session) schedule(0);
    },
    async leave() {
      clearTimeout(timer);
      session += 1;
      if (id && studio) await lib.saveStudio(id, studio).catch(() => {});
      rgba = null; // free the big buffers while tracing
      releaseCanvas(originalCanvas);
      originalCanvas = null;
      releaseCanvas(composite);
      composite = null;
      compositeOf = null;
      releaseCanvas(scratch);
      lastGray = null;
      stepGrays = null;
    },
  });
}
