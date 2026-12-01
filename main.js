/*
"use strict";
*/

(async () => {
  const M = App.math;
  const canvas = document.getElementById("gpu-canvas");

  const state = {
    degrees: [30, 25, 0],   // [yaw, pitch, roll]
    quatMatrix: null,       // set while showing a SLERP orientation
    quat: null,
    keyframeTime: null,     // non-null while the A -> B tool is in use
    activity: null,         // running animation: { type, start, ... }
  };

  let renderer = null, scene = null, camera = null, ui = null;
  let framePending = false;

  /** Ask for one redraw; several requests in one tick are merged. */
  function requestRender() {
    if (framePending || !scene) return;
    framePending = true;
    requestAnimationFrame(frame);
  }

  const radians = (degrees) => degrees.map((d) => d * M.DEG);

  /** Orientation currently shown: from SLERP if active, else from Euler. */
  const orientation = () => state.quatMatrix || M.eulerToMatrix(radians(state.degrees));

  function stopActivity() {
    state.activity = null;
    ui.setAnimating(false);
  }

  /** Leave interpolation mode when the user edits the angles directly. */
  function manualMode() {
    stopActivity();
    state.quatMatrix = state.quat = state.keyframeTime = null;
  }

  /** Show the A -> B interpolation at parameter t. */
  function showInterpolation(t) {
    const a = radians(ui.keyframe(0)), b = radians(ui.keyframe(1));
    const result = App.animation.sample(ui.method, a, b, t);
    state.degrees = result.angles.map((v) => v / M.DEG);
    const useQuat = ui.method === "quat";
    state.quatMatrix = useQuat ? result.matrix : null;
    state.quat = useQuat ? M.slerp(M.eulerToQuat(a), M.eulerToQuat(b), t) : null;
    state.keyframeTime = t;
    ui.setTime(t);
    requestRender();
  }

  function refreshPaths() {
    const a = radians(ui.keyframe(0)), b = radians(ui.keyframe(1));
    const lerp = App.animation.measurePath("euler", a, b, App.Scene.NOSE);
    const slerp = App.animation.measurePath("quat", a, b, App.Scene.NOSE);
    ui.setPathStats(lerp.travelled, slerp.travelled);
    requestRender();
  }

  /** Advance the running animation, if any. `now` is in milliseconds. */
  function step(now) {
    const act = state.activity;
    if (!act) return;
    act.start ??= now;
    const seconds = Math.max(0, now - act.start) / 1000;
    if (act.type === "keyframes") {
      const t = Math.min(1, seconds / ui.duration);
      showInterpolation(t);
      if (t >= 1) stopActivity();
    } else if (act.type === "pitch") {
      const t = Math.min(1, seconds / 1.2);
      const eased = t * t * (3 - 2 * t);          // smoothstep
      state.degrees[1] = act.from + (act.to - act.from) * eased;
      if (t >= 1) state.activity = null;
    }
  }

  function frame(now) {
    framePending = false;
    step(now);
    renderer.resize();
    const aspect = canvas.width / canvas.height;
    const view = camera.matrices(aspect);
    const shown = orientation();

    // In SLERP mode a ghost plane always shows Euler LERP at the same t.
    let ghost = null;
    if (ui.method === "quat" && state.keyframeTime !== null) {
      ghost = {
        matrix: App.animation.sample("euler", radians(ui.keyframe(0)),
          radians(ui.keyframe(1)), state.keyframeTime).matrix,
        color: App.Scene.COLORS.lerp };
    }
    // Gimbal rings always follow the displayed Euler angles.
    const { items, labels } = scene.build(
      { angles: radians(state.degrees), show: ui.show, ghost });
    renderer.render(view, items);
    ui.update(state.degrees, shown,
      state.quat || M.eulerToQuat(radians(state.degrees)));
    ui.drawLabels(labels, view.viewProj, canvas.clientWidth, canvas.clientHeight);

    if (state.activity) requestRender();         // keep animating
  }

  const handlers = {
    angle(index, value) {
      manualMode();
      state.degrees[index] = value;
      requestRender();
    },
    reset() {
      manualMode();
      state.degrees = [0, 0, 0];
      ui.setTime(0);
      requestRender();
    },
    goToPitch(target) {
      manualMode();
      state.activity = { type: "pitch", from: state.degrees[1], to: target };
      requestRender();
    },
    keyframes() {
      if (state.activity?.type === "keyframes") stopActivity();
      refreshPaths();
      if (state.keyframeTime !== null) showInterpolation(state.keyframeTime);
    },
    capture(k) {
      // Under SLERP, state.degrees already holds the extracted Euler angles.
      ui.setKeyframe(k, state.degrees);
      handlers.keyframes();
    },
    animate() {
      const running = state.activity?.type === "keyframes";
      stopActivity();
      if (!running) {
        showInterpolation(0);
        state.activity = { type: "keyframes" };
        ui.setAnimating(true);
      }
      requestRender();
    },
    scrub(t) {
      stopActivity();
      showInterpolation(t);
    },
    view(name) { camera.setView(name); },
    display() { requestRender(); },
  };

  ui = new App.UI(handlers);
  try {
    renderer = await App.Renderer.create(canvas, (msg) => ui.showError(msg));
    scene = new App.Scene(renderer);
  } catch (error) {
    console.error(error);
    ui.showError(error.message);
    return;
  }
  camera = new App.OrbitCamera(canvas, requestRender);
  new ResizeObserver(requestRender).observe(canvas);
  refreshPaths();
})();
