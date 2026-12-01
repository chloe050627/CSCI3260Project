/*
 * CSCI3260 Project - Gimbal Lock Visualizer
 * File    : js/math3d.js
 * Purpose : Hand-written vector, matrix and quaternion math.
 * Convention: 4x4 matrices are column-major Float32Array(16) (same layout as
 *   WGSL), column vectors, right-handed world, angles in radians.
 *   Element (row r, column c) is stored at index c*4 + r.
 */
"use strict";
window.App = window.App || {};

App.math = (() => {
  const DEG = Math.PI / 180;

  /* ---------- 3D vectors (plain arrays) ---------- */
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1],
                           a[2] * b[0] - a[0] * b[2],
                           a[0] * b[1] - a[1] * b[0]];
  const normalize = (a) => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

  /* ---------- 4x4 matrices ---------- */
  function identity() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  /** Returns a * b (b is applied to the vector first). */
  function multiply(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
      }
    }
    return out;
  }

  /* Elementary rotations (Lecture 3: 3D transformations). */
  function rotationX(t) {
    const m = identity(), c = Math.cos(t), s = Math.sin(t);
    m[5] = c; m[9] = -s; m[6] = s; m[10] = c;
    return m;
  }
  function rotationY(t) {
    const m = identity(), c = Math.cos(t), s = Math.sin(t);
    m[0] = c; m[8] = s; m[2] = -s; m[10] = c;
    return m;
  }
  function rotationZ(t) {
    const m = identity(), c = Math.cos(t), s = Math.sin(t);
    m[0] = c; m[4] = -s; m[1] = s; m[5] = c;
    return m;
  }

  /** Transform a point (w = 1) by an affine matrix. */
  const transformPoint = (m, p) => [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

  /** View matrix: world space -> camera space (camera looks along -z). */
  function lookAt(eye, target, up) {
    const z = normalize(sub(eye, target));
    const x = normalize(cross(up, z));
    const y = cross(z, x);
    return new Float32Array([
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
  }

  /** Perspective projection with WebGPU clip-space depth in [0, 1]. */
  function perspective(fovY, aspect, near, far) {
    const f = 1 / Math.tan(fovY / 2);
    const m = new Float32Array(16);
    m[0] = f / aspect;
    m[5] = f;
    m[10] = far / (near - far);
    m[11] = -1;
    m[14] = near * far / (near - far);
    return m;
  }

  /* ---------- Euler angles: order Y (yaw) - X (pitch) - Z (roll) ---------- */

  /** The three nested gimbal frames. e = [yaw, pitch, roll] in radians. */
  function gimbalFrames(e) {
    const outer = rotationY(e[0]);                   // yaw only
    const middle = multiply(outer, rotationX(e[1])); // yaw, then pitch
    const inner = multiply(middle, rotationZ(e[2])); // full orientation R
    return { outer, middle, inner };
  }
  const eulerToMatrix = (e) => gimbalFrames(e).inner;

  /**
   * Inverse of eulerToMatrix. Pitch is returned in [-90, 90] degrees.
   * At gimbal lock only (yaw -/+ roll) is defined, so roll is set to 0.
   */
  function matrixToEuler(m) {
    const sinPitch = Math.max(-1, Math.min(1, -m[9]));        // -m[1][2]
    const cosPitch = Math.hypot(m[1], m[5]);                  // |row 1, cols 0-1|
    const pitch = Math.atan2(sinPitch, cosPitch);
    if (cosPitch > 1e-5) {
      return [Math.atan2(m[8], m[10]), pitch, Math.atan2(m[1], m[5])];
    }
    return [Math.atan2(-m[2], m[0]), pitch, 0];
  }

  /* ---------- Quaternions [w, x, y, z] ---------- */
  const axisAngle = (axis, t) => {
    const s = Math.sin(t / 2);
    return [Math.cos(t / 2), axis[0] * s, axis[1] * s, axis[2] * s];
  };
  const quatMultiply = (a, b) => [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];

  /** q = qYaw * qPitch * qRoll, the same order as the matrix product. */
  const eulerToQuat = (e) => quatMultiply(
    quatMultiply(axisAngle([0, 1, 0], e[0]), axisAngle([1, 0, 0], e[1])),
    axisAngle([0, 0, 1], e[2]));

  const quatDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

  /** Spherical linear interpolation along the shortest arc. */
  function slerp(a, b, t) {
    let d = quatDot(a, b);
    if (d < 0) { b = b.map((v) => -v); d = -d; }  // q and -q: same rotation
    let wa = 1 - t, wb = t;                       // fallback for tiny angles
    if (d < 0.9995) {
      const omega = Math.acos(d), s = Math.sin(omega);
      wa = Math.sin((1 - t) * omega) / s;
      wb = Math.sin(t * omega) / s;
    }
    const q = a.map((v, i) => wa * v + wb * b[i]);
    const len = Math.hypot(...q);
    return q.map((v) => v / len);
  }

  function quatToMatrix([w, x, y, z]) {
    return new Float32Array([
      1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0,
      2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0,
      2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0,
      0, 0, 0, 1]);
  }

  /** Rotation angle (radians) needed to get from orientation a to b. */
  const quatAngle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(quatDot(a, b))));

  return { DEG, add, sub, scale, dot, cross, normalize, identity, multiply,
           rotationX, rotationY, rotationZ, transformPoint, lookAt, perspective,
           gimbalFrames, eulerToMatrix, matrixToEuler,
           eulerToQuat, slerp, quatToMatrix, quatAngle };
})();

