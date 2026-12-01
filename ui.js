App.UI = class {
  static NAMES = ["yaw", "pitch", "roll"];

  /** handlers: callbacks supplied by main.js */
  constructor(handlers) {
    this.handlers = handlers;
    this.$ = (id) => document.getElementById(id);
    this.buildAngleRows();
    this.buildKeyframeRows();
    this.bind();
    this.labelPool = [];
    this.last = {};          
  }

  /** Read a number box, clamped to [-180, 180]; null if it is not a number. */
  static readAngle(input) {
    const v = input.valueAsNumber;
    return Number.isFinite(v) ? Math.max(-180, Math.min(180, v)) : null;
  }

  buildAngleRows() {
    this.angleInputs = App.UI.NAMES.map((name, i) => {
      const row = document.createElement("div");
      row.className = `angle-row ${name}`;
      row.innerHTML = `<b>${name}</b>
        <input type="range" min="-180" max="180" step="0.5" value="0" aria-label="${name} slider">
        <input type="number" min="-180" max="180" step="1" value="0" aria-label="${name} degrees">`;
      this.$("angle-rows").append(row);
      const [slider, box] = row.querySelectorAll("input");
      slider.addEventListener("input", () => this.handlers.angle(i, slider.valueAsNumber));
      box.addEventListener("change", () => {
        const v = App.UI.readAngle(box);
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
      row.innerHTML = `<th>${label}</th>` + App.UI.NAMES.map((name, i) =>
        `<td><input type="number" min="-180" max="180" value="${defaults[k][i]}"
             aria-label="keyframe ${label} ${name}"></td>`).join("") +
        `<td><button title="Copy the current angles">Set</button></td>`;
      this.$("keyframes").tBodies[0].append(row);
      const boxes = [...row.querySelectorAll("input")];
      boxes.forEach((b) => b.addEventListener("change", () => {
        b.value = App.UI.readAngle(b) ?? 0;
        this.handlers.keyframes();
      }));
      row.querySelector("button").addEventListener("click",
        () => this.handlers.capture(k));
      return boxes;
    });
  }

  bind() {
    const h = this.handlers;
    const on = (id, type, fn) => this.$(id).addEventListener(type, fn);
    document.querySelectorAll("[data-pitch]").forEach((b) =>
      b.addEventListener("click", () => h.goToPitch(Number(b.dataset.pitch))));
    document.querySelectorAll("[data-view]").forEach((b) =>
      b.addEventListener("click", () => h.view(b.dataset.view)));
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

  /* ---------- reading the controls ---------- */
  get method() { return this.$("method").value; }
  get duration() { return this.$("duration").valueAsNumber; }
  get time() { return this.$("time").valueAsNumber; }
  get show() {
    const c = (id) => this.$(id).checked;
    return { plane: c("show-plane"), gimbals: c("show-gimbals"), axes: c("show-axes"),
             world: c("show-world") };
  }
  keyframe(k) { return this.keyInputs[k].map((b) => App.UI.readAngle(b) ?? 0); }
  setKeyframe(k, degrees) {
    this.keyInputs[k].forEach((b, i) => { b.value = Math.round(degrees[i] * 10) / 10; });
  }

  /* ---------- writing to the page ---------- */
  setTime(t) {
    this.$("time").value = t;
    this.$("time-out").textContent = t.toFixed(2);
  }

  setAnimating(animating) {
    this.$("animate").textContent = animating ? "Stop" : "Animate";
  }

  setPathStats(lerpAngle, slerpAngle) {
    this.$("path-stats").textContent =
      `Total rotation from A to B: LERP ${(lerpAngle / App.math.DEG).toFixed(0)}°, ` +
      `SLERP ${(slerpAngle / App.math.DEG).toFixed(0)}°`;
  }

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

  /** Refresh sliders, matrices, quaternion and the status badge. */
  update(degrees, orientation, quat) {
    const M = App.math;
    this.angleInputs.forEach(({ slider, box }, i) => {
      slider.value = degrees[i];
      if (document.activeElement !== box) box.value = Math.round(degrees[i] * 10) / 10;
    });
    const r = degrees.map((d) => d * M.DEG);
    this.matrixHTML("m-yaw", M.rotationY(r[0]));
    this.matrixHTML("m-pitch", M.rotationX(r[1]));
    this.matrixHTML("m-roll", M.rotationZ(r[2]));
    this.matrixHTML("m-total", orientation);
    this.$("quat").textContent =
      `Quaternion (w, x, y, z) = (${quat.map((v) => v.toFixed(3)).join(", ")})`;

    // |cos pitch| is 0 at gimbal lock. Thresholds: about 1 and 15 degrees.
    const lock = Math.abs(Math.cos(r[1]));
    const state = lock < 0.0175 ? "locked" : lock < 0.26 ? "near" : "ok";
    const status = this.$("status");
    status.className = state;
    status.textContent = { ok: "3 degrees of freedom",
      near: "Approaching gimbal lock", locked: "GIMBAL LOCK" }[state];
  }

  /** Project world-space label anchors to CSS pixels. */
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
      if (!label) { el.hidden = true; return; }
      const [x, y, z] = label.at, m = viewProj;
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
};
