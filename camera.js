/*
 * CSCI3260 Project - Gimbal Lock Visualizer
 * File    : js/camera.js
 * Purpose : Orbit camera (spherical coordinates around a target point).
 *           Left drag = orbit, right/middle/Shift drag = pan, wheel = zoom.
 *           Touch: one finger orbits, two fingers pinch-zoom and pan.
 
"use strict";
window.App = window.App || {};
*/

App.OrbitCamera = class {
  static VIEWS = {               // [azimuth, elevation] in degrees
    iso: [35, 22], front: [0, 0], side: [90, 0], top: [0, 89] };
  static FOV = 45 * Math.PI / 180;

  constructor(canvas, onChange) {
    this.canvas = canvas;
    this.onChange = onChange;
    this.pointers = new Map();   // active pointers: id -> {x, y, pan}
    this.setView("iso");
    this.attach();
  }

  setView(name) {
    const [azimuth, elevation] = App.OrbitCamera.VIEWS[name];
    this.azimuth = azimuth * App.math.DEG;
    this.elevation = elevation * App.math.DEG;
    this.distance = 11.5;
    this.target = [0, -0.2, 0];
    this.onChange();
  }

  eye() {
    const c = Math.cos(this.elevation);
    return App.math.add(this.target, App.math.scale(
      [c * Math.sin(this.azimuth), Math.sin(this.elevation),
       c * Math.cos(this.azimuth)], this.distance));
  }

  /** Returns the combined projection * view matrix and the eye position. */
  matrices(aspect) {
    const M = App.math, eye = this.eye();
    // Widen the vertical field of view on tall windows so the rings still fit.
    const fov = aspect < 1
      ? 2 * Math.atan(Math.tan(App.OrbitCamera.FOV / 2) / aspect) : App.OrbitCamera.FOV;
    return { eye, viewProj: M.multiply(M.perspective(fov, aspect, 0.1, 100),
                                       M.lookAt(eye, this.target, [0, 1, 0])) };
  }

  orbit(dx, dy) {
    const limit = 89 * App.math.DEG;   // stop before the up vector degenerates
    this.azimuth -= dx * 0.007;
    this.elevation = Math.max(-limit, Math.min(limit, this.elevation + dy * 0.007));
  }

  pan(dx, dy) {
    const M = App.math;
    const forward = M.normalize(M.sub(this.target, this.eye()));
    const right = M.normalize(M.cross(forward, [0, 1, 0]));
    const up = M.cross(right, forward);
    // World units per screen pixel at the target distance.
    const k = 2 * this.distance * Math.tan(App.OrbitCamera.FOV / 2) /
              this.canvas.clientHeight;
    this.target = M.add(this.target,
      M.add(M.scale(right, -dx * k), M.scale(up, dy * k)));
  }

  zoom(factor) {
    this.distance = Math.max(4, Math.min(30, this.distance * factor));
  }

  attach() {
    const el = this.canvas;
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId,
        { x: e.clientX, y: e.clientY, pan: e.button !== 0 || e.shiftKey });
    });
    el.addEventListener("pointermove", (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (this.pointers.size === 2) {           // two-finger gesture
        const other = [...this.pointers.values()].find((q) => q !== p);
        const before = Math.hypot(p.x - other.x, p.y - other.y);
        const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
        if (after > 0) this.zoom(before / after);
        this.pan(dx / 2, dy / 2);
      } else if (p.pan) {
        this.pan(dx, dy);
      } else {
        this.orbit(dx, dy);
      }
      p.x = e.clientX; p.y = e.clientY;
      this.onChange();
    });
    const release = (e) => this.pointers.delete(e.pointerId);
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.001));
      this.onChange();
    }, { passive: false });
  }
};
