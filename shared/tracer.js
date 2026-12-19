/* TraceLens tracing tools, shared by the PC-linked phone page (web/phone) and the
 * standalone phone app (web/app): rear camera + transparent drawing overlay. */

export const COLORS = ["#38BDF8", "#000000", "#EF4444", "#22C55E", "#FFFFFF"];

const sizeOf = (src) => ({ w: src.naturalWidth || src.width, h: src.naturalHeight || src.height });

/**
 * controls: { lockBtn, opacity, rotation, rotationValue, rotateBtn, flipBtn, gridBtn,
 *             modeBtn, colorBtn, colorSwatch, resetBtn }
 * t(key) -> text; onMessage(key | null, args, isError) shows camera messages;
 * onChange(state) runs after every change the user makes (used to save it).
 */
export function createTracer({ video, canvas, controls, t, onMessage = () => {}, onChange = () => {}, active = true }) {
  const ctx = canvas.getContext("2d");
  let image = null;      // line drawing (img or canvas)
  let tinted = null;     // the drawing in the chosen color
  let colorImage = null; // full-color original, when available
  let wakeLock = null;
  let isActive = active;
  let deviceId = null;
  let cameraMessage = false;
  let cameraGeneration = 0; // only the newest camera start may keep its stream

  const state = {
    x: 0, y: 0, scale: 1, rotation: 0,
    flip: false, grid: false, locked: false,
    opacity: 0.6, colorIndex: 0, colorMode: false,
  };

  const changed = () => onChange(getState());

  // ------------------------------------------------------------------- camera
  function stopCamera() {
    const stream = video.srcObject;
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
    video.srcObject = null;
  }

  function showCameraMessage(key, args) {
    cameraMessage = true;
    onMessage(key, args, true);
  }

  async function startCamera(nextDeviceId) {
    if (nextDeviceId !== undefined) deviceId = nextDeviceId;
    const generation = ++cameraGeneration;
    stopCamera();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraMessage("phone.camera_unsupported");
      return;
    }
    const video_ = deviceId
      ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      : { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: video_, audio: false });
      // A newer start (lens switch, leaving and re-entering) won: release this camera.
      if (!isActive || generation !== cameraGeneration) { stream.getTracks().forEach((tr) => tr.stop()); return; }
      video.srcObject = stream;
      await video.play().catch(() => {});
      if (cameraMessage) { cameraMessage = false; onMessage(null); }
    } catch (err) {
      if (generation !== cameraGeneration) return;
      if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) {
        showCameraMessage("phone.camera_denied");
      } else if (deviceId && err && err.name === "OverconstrainedError") {
        deviceId = null; // that lens is gone: fall back to the default rear camera
        await startCamera();
      } else {
        showCameraMessage("phone.camera_error", { error: (err && (err.name || err.message)) || "?" });
      }
    }
  }

  function cameraIsLive() {
    const stream = video.srcObject;
    // iOS can leave a track "live" but muted after returning from the background.
    return !!stream && stream.getVideoTracks().some((track) => track.readyState === "live" && !track.muted);
  }

  /** Rear cameras the browser names (e.g. iPhone "Back Ultra Wide Camera"); [] if unknown. */
  async function listBackCameras() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === "videoinput" && /back|rear|environment|خلفي/i.test(d.label));
  }

  // ------------------------------------------------------------------ drawing
  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    requestDraw();
  }

  function rebuildTint() {
    if (!image) { tinted = null; return; }
    const { w, h } = sizeOf(image);
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d");
    octx.drawImage(image, 0, 0);
    octx.globalCompositeOperation = "source-in";
    octx.fillStyle = COLORS[state.colorIndex];
    octx.fillRect(0, 0, off.width, off.height);
    tinted = off;
  }

  function fitScale() {
    if (!image) return 1;
    const { w, h } = sizeOf(image);
    return Math.min((window.innerWidth * 0.8) / w, (window.innerHeight * 0.6) / h);
  }

  function resetTransform() {
    state.x = 0; state.y = 0; state.flip = false;
    state.scale = fitScale();
    controls.flipBtn.setAttribute("aria-pressed", "false");
    setRotation(0);
  }

  let drawPending = false;
  function requestDraw() {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(draw);
  }

  function draw() {
    drawPending = false;
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (tinted) {
      const iw = tinted.width;
      const ih = tinted.height;
      ctx.save();
      ctx.globalAlpha = state.opacity;
      ctx.translate(w / 2 + state.x, h / 2 + state.y);
      ctx.rotate(state.rotation);
      ctx.scale(state.flip ? -state.scale : state.scale, state.scale);
      if (colorModeOn()) {
        // Same box as the line art, so switching modes keeps the drawing in place.
        ctx.drawImage(colorImage, -iw / 2, -ih / 2, iw, ih);
      } else {
        ctx.drawImage(tinted, -iw / 2, -ih / 2);
      }
      ctx.restore();
    }

    if (state.grid) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = COLORS[state.colorIndex];
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 8; i++) {
        const gx = Math.round((w * i) / 8) + 0.5;
        const gy = Math.round((h * i) / 8) + 0.5;
        ctx.moveTo(gx, 0); ctx.lineTo(gx, h);
        ctx.moveTo(0, gy); ctx.lineTo(w, gy);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // ----------------------------------------------------------------- overlay
  // The wanted mode survives until the color picture arrives; it shows only when there is one.
  const colorModeOn = () => state.colorMode && !!colorImage;

  function updateModeButtons() {
    controls.modeBtn.disabled = !colorImage;
    controls.modeBtn.setAttribute("aria-pressed", String(colorModeOn()));
    controls.colorBtn.disabled = colorModeOn();
  }

  /** Show a new line drawing; resetView fits it to the screen. */
  function setOverlay(lineImage, { resetView = true } = {}) {
    image = lineImage;
    rebuildTint();
    if (resetView) resetTransform(); else requestDraw();
  }

  function setColorImage(img) {
    colorImage = img || null;
    updateModeButtons();
    requestDraw();
  }

  const hasOverlay = () => !!image;

  // ----------------------------------------------------------------- gestures
  const pointers = new Map();
  let gesture = null;

  function snapshotGesture() {
    const pts = [...pointers.values()];
    if (pts.length === 1) {
      gesture = { kind: "move", sx: pts[0].x, sy: pts[0].y, ox: state.x, oy: state.y };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      gesture = {
        kind: "pinch",
        dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
        mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
        scale: state.scale, ox: state.x, oy: state.y,
      };
    } else {
      gesture = null;
    }
  }

  // ---------------------------------------------------------------- wake lock
  async function requestWakeLock() {
    if (!isActive || wakeLock || !("wakeLock" in navigator)) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch (_) { /* unsupported or denied: tracing still works */ }
  }

  function releaseWakeLock() {
    if (wakeLock) wakeLock.release().catch(() => {});
    wakeLock = null;
  }

  // Any tap (Lock button, sliders, the drawing) may start the wake lock.
  document.addEventListener("pointerdown", requestWakeLock, true);

  const onCanvasDown = (e) => {
    if (state.locked) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    snapshotGesture();
  };

  const onCanvasMove = (e) => {
    if (state.locked || !pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.values()];
    if (gesture.kind === "move" && pts.length === 1) {
      state.x = gesture.ox + (pts[0].x - gesture.sx);
      state.y = gesture.oy + (pts[0].y - gesture.sy);
    } else if (gesture.kind === "pinch" && pts.length >= 2) {
      const [a, b] = pts;
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      // Two fingers only zoom; rotation has its own slider and button.
      state.scale = Math.min(20, Math.max(0.02, gesture.scale * (dist / gesture.dist)));
      state.x = gesture.ox + ((a.x + b.x) / 2 - gesture.mx);
      state.y = gesture.oy + ((a.y + b.y) / 2 - gesture.my);
    }
    requestDraw();
  };

  const endPointer = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    snapshotGesture();
    if (pointers.size === 0) changed();
  };
  canvas.addEventListener("pointerdown", onCanvasDown);
  canvas.addEventListener("pointermove", onCanvasMove);
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  // iOS Safari: block page pinch-zoom outside the canvas too.
  const blockGesture = (e) => e.preventDefault();
  document.addEventListener("gesturestart", blockGesture);

  // -------------------------------------------------------------------- tools
  function updateLockButton() {
    const btn = controls.lockBtn;
    btn.setAttribute("aria-pressed", String(state.locked));
    const icon = btn.querySelector(".icon");
    const label = btn.querySelector(".label");
    if (icon) icon.textContent = state.locked ? "🔒" : "🔓";
    if (label) label.textContent = t(state.locked ? "phone.unlock" : "phone.lock");
    document.body.classList.toggle("locked", state.locked);
  }

  function setLocked(locked) {
    state.locked = !!locked;
    pointers.clear();
    gesture = null;
    updateLockButton();
  }

  controls.lockBtn.addEventListener("click", () => setLocked(!state.locked));

  // Rotation in whole degrees, kept within -180..180 and shown in the counter.
  function setRotation(degrees) {
    let d = Math.round(degrees) % 360;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    state.rotation = (d * Math.PI) / 180;
    controls.rotation.value = String(d);
    controls.rotationValue.textContent = d + "°";
    requestDraw();
  }

  controls.rotation.addEventListener("input", (e) => { setRotation(Number(e.target.value)); changed(); });

  controls.rotateBtn.addEventListener("click", () => {
    setRotation(Number(controls.rotation.value) + 90);
    changed();
  });

  controls.opacity.addEventListener("input", (e) => {
    state.opacity = Number(e.target.value) / 100;
    requestDraw();
    changed();
  });

  controls.flipBtn.addEventListener("click", (e) => {
    state.flip = !state.flip;
    e.currentTarget.setAttribute("aria-pressed", String(state.flip));
    requestDraw();
    changed();
  });

  controls.gridBtn.addEventListener("click", (e) => {
    state.grid = !state.grid;
    e.currentTarget.setAttribute("aria-pressed", String(state.grid));
    requestDraw();
    changed();
  });

  function setColorIndex(index) {
    state.colorIndex = ((index % COLORS.length) + COLORS.length) % COLORS.length;
    controls.colorSwatch.style.background = COLORS[state.colorIndex];
    rebuildTint();
    requestDraw();
  }

  controls.colorBtn.addEventListener("click", () => { setColorIndex(state.colorIndex + 1); changed(); });

  controls.modeBtn.addEventListener("click", () => {
    if (!colorImage) return;
    state.colorMode = !colorModeOn();
    updateModeButtons();
    requestDraw();
    changed();
  });

  controls.resetBtn.addEventListener("click", () => { resetTransform(); changed(); });

  // ------------------------------------------------------------ saved state
  function getState() {
    return {
      x: state.x, y: state.y, scale: state.scale,
      rotationDeg: Math.round((state.rotation * 180) / Math.PI),
      flip: state.flip, grid: state.grid, opacity: state.opacity,
      colorIndex: state.colorIndex, colorMode: colorModeOn(),
    };
  }

  function applyState(saved) {
    if (!saved) return;
    if (Number.isFinite(saved.x)) state.x = saved.x;
    if (Number.isFinite(saved.y)) state.y = saved.y;
    if (Number.isFinite(saved.scale) && saved.scale > 0) state.scale = saved.scale;
    if (typeof saved.flip === "boolean") state.flip = saved.flip;
    if (typeof saved.grid === "boolean") state.grid = saved.grid;
    if (Number.isFinite(saved.opacity)) state.opacity = Math.min(1, Math.max(0.05, saved.opacity));
    if (typeof saved.colorMode === "boolean") state.colorMode = saved.colorMode;
    controls.flipBtn.setAttribute("aria-pressed", String(state.flip));
    controls.gridBtn.setAttribute("aria-pressed", String(state.grid));
    controls.opacity.value = String(Math.round(state.opacity * 100));
    if (Number.isFinite(saved.colorIndex)) setColorIndex(saved.colorIndex);
    if (Number.isFinite(saved.rotationDeg)) setRotation(saved.rotationDeg);
    updateModeButtons();
    requestDraw();
  }

  // --------------------------------------------------------------- lifecycle
  const onVisibility = () => {
    if (!isActive || document.visibilityState !== "visible") return;
    requestWakeLock();
    if (cameraIsLive()) video.play().catch(() => {});
    else startCamera();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const onOrientation = () => setTimeout(resizeCanvas, 200);
  window.addEventListener("resize", resizeCanvas);
  window.addEventListener("orientationchange", onOrientation);

  /** The app turns tracing off while another screen is shown (camera and wake lock off). */
  function setActive(next) {
    isActive = !!next;
    if (isActive) {
      resizeCanvas();
      requestWakeLock();
    } else {
      stopCamera();
      releaseWakeLock();
      pointers.clear();
      gesture = null;
    }
  }

  function refreshStrings() {
    updateLockButton();
  }

  function destroy() {
    setActive(false);
    document.removeEventListener("pointerdown", requestWakeLock, true);
    document.removeEventListener("gesturestart", blockGesture);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("resize", resizeCanvas);
    window.removeEventListener("orientationchange", onOrientation);
  }

  controls.colorSwatch.style.background = COLORS[state.colorIndex];
  resizeCanvas();
  updateLockButton();

  return {
    setOverlay, setColorImage, hasOverlay, getState, applyState, resetTransform,
    startCamera, stopCamera, cameraIsLive, listBackCameras,
    setLocked, isLocked: () => state.locked, setActive, refreshStrings, destroy,
    currentDeviceId: () => deviceId,
  };
}
