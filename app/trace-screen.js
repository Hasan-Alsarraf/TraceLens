/* Trace: the phone camera with the drawing on top. Every tool of the PC-linked page, plus
 * per-picture memory of the view, the four stages, and a lens switch. */
import { applyStrings, t, getLang, onLangChange } from "./i18n.js";
import { registerScreen, showScreen } from "./router.js";
import { createTracer } from "../shared/tracer.js";
import { STEP_TEXTS } from "../shared/sketch.js";
import { SupersededError } from "./sketch-client.js";
import { decodeImage } from "./importer.js";
import { workingRgba, overlayCanvas, blobToGray } from "./image-utils.js";
import { debounceSave } from "./debounce.js";
import { showToast } from "./ui.js";

const LENS_KEY = "tracelens.lens";

export function mountTraceScreen(lib, client) {
  const $ = (id) => document.getElementById(id);
  const section = $("screen-trace");
  const messageEl = $("traceMessage");

  let id = null;
  let session = 0;
  let stages = null;       // Blob[] when the four-step mode is on
  let stageCanvases = [];  // decoded overlays, by index
  let stepIndex = 0;
  let colorSource = null;  // decoded original, released on leave
  let cameras = [];
  let messageKey = null;

  function showMessage(key, args, isError) {
    messageKey = key;
    if (!key) { messageEl.hidden = true; return; }
    messageEl.textContent = t(key, args);
    messageEl.classList.toggle("error", !!isError);
    messageEl.hidden = false;
  }

  const saver = debounceSave((state) => (id ? lib.saveTrace(id, state) : null), 500);
  const currentState = () => ({ ...tracer.getState(), stepIndex });

  const tracer = createTracer({
    video: $("traceCamera"),
    canvas: $("traceOverlay"),
    t,
    active: false,
    controls: {
      lockBtn: $("traceLockBtn"), opacity: $("traceOpacity"), rotation: $("traceRotation"),
      rotationValue: $("traceRotationValue"), rotateBtn: $("traceRotateBtn"), flipBtn: $("traceFlipBtn"),
      gridBtn: $("traceGridBtn"), modeBtn: $("traceModeBtn"), colorBtn: $("traceColorBtn"),
      colorSwatch: $("traceColorSwatch"), resetBtn: $("traceResetBtn"),
    },
    onMessage: (key, args, isError) => {
      if (!key) { if (messageKey && messageKey.startsWith("phone.camera")) showMessage(null); return; }
      showMessage(key, args, isError);
    },
    onChange: () => saver.schedule(currentState()),
  });

  // ------------------------------------------------------------------ stages
  function renderStepBar() {
    const bar = $("stepBar");
    bar.hidden = !stages;
    if (!stages) return;
    const text = STEP_TEXTS[stepIndex];
    $("stepTitle").textContent = t("webapp.step_of", { n: stepIndex + 1 }) + " · "
      + (getLang() === "ar" ? text.titleAr : text.titleEn);
    $("stepInstruction").textContent = getLang() === "ar" ? text.instructionAr : text.instructionEn;
    $("stepPrev").disabled = stepIndex === 0;
    $("stepNext").disabled = stepIndex === stages.length - 1;
  }

  async function stageCanvas(index) {
    if (!stageCanvases[index]) stageCanvases[index] = overlayCanvas(await blobToGray(stages[index]));
    return stageCanvases[index];
  }

  async function goToStep(index) {
    if (!stages) return;
    const mine = session;
    stepIndex = Math.max(0, Math.min(stages.length - 1, index));
    renderStepBar();
    const canvas = await stageCanvas(stepIndex);
    if (mine !== session) return;
    tracer.setOverlay(canvas, { resetView: false }); // keep the drawing where it is on the paper
    saver.schedule(currentState());
  }

  $("stepPrev").addEventListener("click", () => goToStep(stepIndex - 1));
  $("stepNext").addEventListener("click", () => goToStep(stepIndex + 1));

  // -------------------------------------------------------------------- lens
  async function refreshLenses() {
    try {
      cameras = await tracer.listBackCameras();
    } catch (_) {
      cameras = [];
    }
    $("lensBtn").hidden = cameras.length < 2;
  }

  $("lensBtn").addEventListener("click", async () => {
    if (cameras.length < 2) return;
    const current = tracer.currentDeviceId();
    const at = cameras.findIndex((c) => c.deviceId === current);
    const next = cameras[(at + 1) % cameras.length];
    try { localStorage.setItem(LENS_KEY, next.deviceId); } catch (_) { /* private mode */ }
    await tracer.startCamera(next.deviceId);
  });

  // ---------------------------------------------------------------- lifecycle
  $("traceBack").addEventListener("click", () => showScreen("library"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") saver.flush();
  });
  onLangChange(() => { if (!section.hidden) { tracer.refreshStrings(); renderStepBar(); } });

  async function lineOverlay(picture, settings) {
    if (settings.steps.enabled && settings.steps.stages && settings.steps.stages.length) {
      stages = settings.steps.stages;
      stepIndex = Math.min(Math.max(0, (settings.trace && settings.trace.stepIndex) || 0), stages.length - 1);
      return stageCanvas(stepIndex);
    }
    stages = null;
    stepIndex = 0;
    const rgba = await workingRgba(picture.original);
    return overlayCanvas(await client.sketch(rgba, settings.studio));
  }

  registerScreen("trace", {
    async enter(params) {
      session += 1;
      const mine = session;
      id = params.id;
      stageCanvases = [];
      applyStrings(section);
      tracer.setActive(true);
      tracer.setLocked(false);
      showMessage("webapp.converting");
      let savedLens = null;
      try { savedLens = localStorage.getItem(LENS_KEY); } catch (_) { /* private mode */ }
      const camera = tracer.startCamera(savedLens || null).then(refreshLenses);
      try {
        const [picture, settings] = await Promise.all([lib.getPicture(id), lib.getSettings(id)]);
        if (!picture) { await showScreen("library"); return; }
        const overlay = await lineOverlay(picture, settings);
        if (mine !== session) return;
        // The color original goes in first, so the saved «ألوان» mode can be restored with it.
        const decoded = await decodeImage(picture.original);
        if (mine !== session) { if (decoded.close) decoded.close(); return; }
        colorSource = decoded;
        tracer.setColorImage(decoded.source);
        tracer.setOverlay(overlay, { resetView: !settings.trace });
        if (settings.trace) tracer.applyState(settings.trace);
        renderStepBar();
        if (messageKey === "webapp.converting") showMessage(null);
      } catch (err) {
        if (err instanceof SupersededError) return;
        console.error(err);
        showMessage(null);
        showToast("webapp.unexpected_error", null, { error: true });
      }
      await camera;
    },
    async leave() {
      session += 1;
      await saver.flush();
      tracer.setActive(false);
      tracer.setLocked(false);
      tracer.setColorImage(null);
      if (colorSource && colorSource.close) colorSource.close();
      colorSource = null;
      stageCanvases = [];
      id = null;
    },
  });
}
