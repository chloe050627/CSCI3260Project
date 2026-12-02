// Gimbal Lock Visualizer: page controls (UI) and the app that ties everything together.

import {
  DEG, COLORS, NOSE, GimbalScene,
  rotationX, rotationY, rotationZ,
  eulerToMatrix, eulerToQuat, slerp,
  sampleOrientation, measurePath,
} from "./gimbal.js";
import { Renderer } from "./renderer.js";
import { OrbitCamera } from "./camera.js";

const ANGLE_NAMES = ["yaw", "pitch", "roll"];

// Read a number box, clamped to [-180, 180]. Returns null if it is not a number.
function readAngle(input) {
  const v = input.valueAsNumber;
  return Number.isFinite(v) ? Math.max(-180, Math.min(180, v)) : null;
}

/* ---------- UI: sliders, keyframe table, matrices, labels ---------- */

class UI {
  // handlers: callbacks supplied by the app below
  constructor(handlers) {
    this.handlers = handlers;
    this.$ = (id) => document.getElementById(id);
    this.buildAngleRows();
    this.buildKeyframeRows();
    this.bind();
    this.labelPool = [];
    this.last = {};          // last HTML written per element, to skip no-op updates
  }

  buildAngleRows() {
    this.angleInputs = ANGLE_NAMES.map((name, i) => {
      const row = document.createElement("div");
      row.className = `angle-row ${name}`;
      row.innerHTML = `<b>${name}</b>
        <input type="range" min="-180" max="180" step="0.5" value="0" aria-label="${name} slider">
        <input type="number" min="-180" max="180" step="1" value="0" aria-label="${name} degrees">`;
      this.$("angle-rows").append(row);

      const [slider, box] = row.querySelectorAll("input");
      slider.addEventListener("input", () => this.handlers.angle(i, slider.valueAsNumber));
      box.addEventListener("change", () => {
        const v = readAngle(box);
        if (v !== null) this.handlers.angle(i, v);
        else box.value = slider.value;
      });
      return { slider, box };
    });
  }

  buildKeyframeRows() {
    const defaults = [[-60, 0, 0], [60, 80, 120]];

    this.keyInputs = ["A", "B"].map((label, k) => {
      const row = document.createElement("tr");
      row.innerHTML = `<th>${label}</th>` + ANGLE_NAMES.map((name, i) =>
        `<td><input type="number" min="-180" max="180" value="${defaults[k][i]}"
             aria-label="keyframe ${label} ${name}"></td>`).join("") +
        `<td><button title="Copy the current angles">Set</button></td>`;
      this.$("keyframes").tBodies[0].append(row);

      const boxes = [...row.querySelectorAll("input")];
      boxes.forEach((box) => box.addEventListener("change", () => {
        box.value = readAngle(box) ?? 0;
        this.handlers.keyframes();
      }));
      row.querySelector("button").addEventListener("click", () => this.handlers.capture(k));
      return boxes;
    });
  }

  bind() {
    const h = this.handlers;
    const on = (id, type, fn) => this.$(id).addEventListener(type, fn);

    document.querySelectorAll("[data-pitch]").forEach((button) =>
      button.addEventListener("click", () => h.goToPitch(Number(button.dataset.pitch))));
    document.querySelectorAll("[data-view]").forEach((button) =>
      button.addEventListener("click", () => h.view(button.dataset.view)));

    on("reset-angles", "click", () => h.reset());
    on("animate", "click", () => h.animate());
    on("method", "change", () => h.scrub(this.time));
    on("time", "input", () => h.scrub(this.time));
    on("duration", "input", () => {
      this.$("duration-out").textContent = `${this.duration} s`;
    });
    for (const id of ["show-plane", "show-gimbals", "show-axes", "show-world"]) {
      on(id, "change", () => h.display());
    }
  }

  /* ----- reading the controls ----- */

  get method() { return this.$("method").value; }
  get duration() { return this.$("duration").valueAsNumber; }
  get time() { return this.$("time").valueAsNumber; }

  get show() {
    const checked = (id) => this.$(id).checked;
    return {
      plane: checked("show-plane"),
      gimbals: checked("show-gimbals"),
      axes: checked("show-axes"),
      world: checked("show-world"),
    };
  }

  keyframe(k) {
    return this.keyInputs[k].map((box) => readAngle(box) ?? 0);
  }

  setKeyframe(k, degrees) {
    this.keyInputs[k].forEach((box, i) => {
      box.value = Math.round(degrees[i] * 10) / 10;
    });
  }

  /* ----- writing to the page ----- */

  setTime(t) {
    this.$("time").value = t;
    this.$("time-out").textContent = t.toFixed(2);
  }

  setAnimating(animating) {
    this.$("animate").textContent = animating ? "Stop" : "Animate";
  }

  setPathStats(lerpAngle, slerpAngle) {
    this.$("path-stats").textContent =
      `Total rotation from A to B: LERP ${(lerpAngle / DEG).toFixed(0)}°, ` +
      `SLERP ${(slerpAngle / DEG).toFixed(0)}°`;
  }

  // Only touch the DOM when the content actually changed.
  html(id, content) {
    if (this.last[id] !== content) {
      this.$(id).innerHTML = content;
      this.last[id] = content;
    }
  }

  matrixHTML(id, m) {
    const rows = [0, 1, 2].map((r) => "<tr>" + [0, 1, 2].map((c) => {
      const v = m[c * 4 + r];
      return `<td>${(Math.abs(v) < 0.0005 ? 0 : v).toFixed(3)}</td>`;
    }).join("") + "</tr>").join("");
    this.html(id, rows);
  }

  // Refresh sliders, matrices, quaternion and the status badge.
  update(degrees, orientation, quat) {
    this.angleInputs.forEach(({ slider, box }, i) => {
      slider.value = degrees[i];
      if (document.activeElement !== box) box.value = Math.round(degrees[i] * 10) / 10;
    });

    const r = degrees.map((d) => d * DEG);
    this.matrixHTML("m-yaw", rotationY(r[0]));
    this.matrixHTML("m-pitch", rotationX(r[1]));
    this.matrixHTML("m-roll", rotationZ(r[2]));
    this.matrixHTML("m-total", orientation);
    this.$("quat").textContent =
      `Quaternion (w, x, y, z) = (${quat.map((v) => v.toFixed(3)).join(", ")})`;

    // |cos pitch| is 0 at gimbal lock. Thresholds: about 1 and 15 degrees.
    const lock = Math.abs(Math.cos(r[1]));
    const lockState = lock < 0.0175 ? "locked" : lock < 0.26 ? "near" : "ok";
    const status = this.$("status");
    status.className = lockState;
    status.textContent = {
      ok: "3 degrees of freedom",
      near: "Approaching gimbal lock",
      locked: "GIMBAL LOCK",
    }[lockState];
  }

  // Project world-space label anchors to CSS pixels.
  drawLabels(labels, viewProj, width, height) {
    const layer = this.$("labels");
    while (this.labelPool.length < labels.length) {
      const el = document.createElement("span");
      el.className = "label3d";
      layer.append(el);
      this.labelPool.push(el);
    }

    this.labelPool.forEach((el, i) => {
      const label = labels[i];
      if (!label) {
        el.hidden = true;
        return;
      }

      const [x, y, z] = label.at;
      const m = viewProj;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      el.hidden = w <= 0;                     // behind the camera
      if (el.hidden) return;

      const ndcX = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
      const ndcY = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
      el.textContent = label.text;
      el.style.color = `rgb(${label.color.map((v) => Math.round(v * 255)).join(",")})`;
      el.style.left = `${(ndcX * 0.5 + 0.5) * width}px`;
      el.style.top = `${(0.5 - ndcY * 0.5) * height}px`;
    });
  }

  showError(message) {
    this.$("error").hidden = false;
    this.$("error").textContent = message;
    this.$("status").hidden = true;
  }
}

/* ---------- App ---------- */

async function main() {
  const canvas = document.getElementById("gpu-canvas");

  const state = {
    degrees: [30, 25, 0],   // [yaw, pitch, roll]
    quatMatrix: null,       // set while showing a SLERP orientation
    quat: null,
    keyframeTime: null,     // non-null while the A -> B tool is in use
    activity: null,         // running animation: { type, start, ... }
  };

  let renderer = null;
  let scene = null;
  let camera = null;
  let ui = null;
  let framePending = false;

  // Ask for one redraw; several requests in one tick are merged.
  function requestRender() {
    if (framePending || !scene) return;
    framePending = true;
    requestAnimationFrame(frame);
  }

  const toRadians = (degrees) => degrees.map((d) => d * DEG);

  // Orientation currently shown: from SLERP if active, else from the Euler angles.
  const orientation = () => state.quatMatrix || eulerToMatrix(toRadians(state.degrees));

  function stopActivity() {
    state.activity = null;
    ui.setAnimating(false);
  }

  // Leave interpolation mode when the user edits the angles directly.
  function manualMode() {
    stopActivity();
    state.quatMatrix = state.quat = state.keyframeTime = null;
  }

  // Show the A -> B interpolation at parameter t.
  function showInterpolation(t) {
    const a = toRadians(ui.keyframe(0));
    const b = toRadians(ui.keyframe(1));
    const result = sampleOrientation(ui.method, a, b, t);
    const useQuat = ui.method === "quat";

    state.degrees = result.angles.map((v) => v / DEG);
    state.quatMatrix = useQuat ? result.matrix : null;
    state.quat = useQuat ? slerp(eulerToQuat(a), eulerToQuat(b), t) : null;
    state.keyframeTime = t;
    ui.setTime(t);
    requestRender();
  }

  function refreshPaths() {
    const a = toRadians(ui.keyframe(0));
    const b = toRadians(ui.keyframe(1));
    const lerp = measurePath("euler", a, b, NOSE);
    const slerpPath = measurePath("quat", a, b, NOSE);
    ui.setPathStats(lerp.travelled, slerpPath.travelled);
    requestRender();
  }

  // Advance the running animation, if any. `now` is in milliseconds.
  function step(now) {
    const activity = state.activity;
    if (!activity) return;

    activity.start ??= now;
    const seconds = Math.max(0, now - activity.start) / 1000;

    if (activity.type === "keyframes") {
      const t = Math.min(1, seconds / ui.duration);
      showInterpolation(t);
      if (t >= 1) stopActivity();
    } else if (activity.type === "pitch") {
      const t = Math.min(1, seconds / 1.2);
      const eased = t * t * (3 - 2 * t);          // smoothstep
      state.degrees[1] = activity.from + (activity.to - activity.from) * eased;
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
        matrix: sampleOrientation("euler", toRadians(ui.keyframe(0)),
          toRadians(ui.keyframe(1)), state.keyframeTime).matrix,
        color: COLORS.lerp,
      };
    }

    // Gimbal rings always follow the displayed Euler angles.
    const { items, labels } = scene.build({
      angles: toRadians(state.degrees),
      show: ui.show,
      ghost,
    });
    renderer.render(view, items);

    ui.update(state.degrees, shown, state.quat || eulerToQuat(toRadians(state.degrees)));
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

  ui = new UI(handlers);

  try {
    renderer = await Renderer.create(canvas, (msg) => ui.showError(msg));
    scene = new GimbalScene(renderer);
  } catch (error) {
    console.error(error);
    ui.showError(error.message);
    return;
  }

  camera = new OrbitCamera(canvas, requestRender);
  new ResizeObserver(requestRender).observe(canvas);
  refreshPaths();
}

main();
