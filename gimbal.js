// Gimbal lock logic: rotation math, Euler vs quaternion interpolation,
// and the scene (airplane + three gimbal rings) that gets drawn.
//
// Conventions: 4x4 matrices are column-major Float32Array(16) (same layout as
// WGSL), column vectors, right-handed world, angles in radians. Element
// (row r, column c) is stored at index c * 4 + r.
//
// Euler order is Y (yaw) - X (pitch) - Z (roll):
//   outer  ring (yaw)   : XY plane, turns about Y
//   middle ring (pitch) : XZ plane, turns about X
//   inner  ring (roll)  : YZ plane, turns about Z

import {
  add, sub, scale, dot, cross, normalize,
  airplaneMesh, gimbalMesh, standMesh, worldAxesMesh, gridMesh,
  arrowMesh, dashedRodMesh,
} from "./geometry.js";

export const DEG = Math.PI / 180;

/* ---------- 4x4 matrices ---------- */

export function identity() {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

// Returns a * b (b is applied to the vector first).
export function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return out;
}

export function rotationX(t) {
  const m = identity(), c = Math.cos(t), s = Math.sin(t);
  m[5] = c; m[9] = -s; m[6] = s; m[10] = c;
  return m;
}

export function rotationY(t) {
  const m = identity(), c = Math.cos(t), s = Math.sin(t);
  m[0] = c; m[8] = s; m[2] = -s; m[10] = c;
  return m;
}

export function rotationZ(t) {
  const m = identity(), c = Math.cos(t), s = Math.sin(t);
  m[0] = c; m[4] = -s; m[1] = s; m[5] = c;
  return m;
}

// Transform a point (w = 1) by an affine matrix.
export const transformPoint = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

// View matrix: world space -> camera space (the camera looks along -z).
export function lookAt(eye, target, up) {
  const z = normalize(sub(eye, target));
  const x = normalize(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}

// Perspective projection with WebGPU clip-space depth in [0, 1].
export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = far / (near - far);
  m[11] = -1;
  m[14] = near * far / (near - far);
  return m;
}

/* ---------- Euler angles ---------- */

// The three nested gimbal frames. e = [yaw, pitch, roll] in radians.
export function gimbalFrames(e) {
  const outer = rotationY(e[0]);                    // yaw only
  const middle = multiply(outer, rotationX(e[1]));  // yaw, then pitch
  const inner = multiply(middle, rotationZ(e[2]));  // full orientation R
  return { outer, middle, inner };
}

export const eulerToMatrix = (e) => gimbalFrames(e).inner;

// Inverse of eulerToMatrix. Pitch is returned in [-90, 90] degrees.
// At gimbal lock only (yaw -/+ roll) is defined, so roll is set to 0.
export function matrixToEuler(m) {
  const sinPitch = Math.max(-1, Math.min(1, -m[9]));
  const cosPitch = Math.hypot(m[1], m[5]);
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
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];

// q = qYaw * qPitch * qRoll, the same order as the matrix product.
export const eulerToQuat = (e) => quatMultiply(
  quatMultiply(axisAngle([0, 1, 0], e[0]), axisAngle([1, 0, 0], e[1])),
  axisAngle([0, 0, 1], e[2]));

const quatDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

// Spherical linear interpolation along the shortest arc.
export function slerp(a, b, t) {
  let d = quatDot(a, b);
  if (d < 0) {            // q and -q are the same rotation
    b = b.map((v) => -v);
    d = -d;
  }

  let wa = 1 - t, wb = t; // fallback for tiny angles
  if (d < 0.9995) {
    const omega = Math.acos(d);
    const s = Math.sin(omega);
    wa = Math.sin((1 - t) * omega) / s;
    wb = Math.sin(t * omega) / s;
  }

  const q = a.map((v, i) => wa * v + wb * b[i]);
  const len = Math.hypot(...q);
  return q.map((v) => v / len);
}

export function quatToMatrix([w, x, y, z]) {
  return new Float32Array([
    1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 0,
    2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x), 0,
    2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ]);
}

// Rotation angle (radians) needed to get from orientation a to orientation b.
const quatAngle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(quatDot(a, b))));

/* ---------- Keyframe interpolation ---------- */

// Linear interpolation of each Euler angle on its own.
const lerpEuler = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// Orientation at parameter t for either method ("euler" or "quat").
// Angles are in radians.
export function sampleOrientation(method, a, b, t) {
  if (method === "euler") {
    const angles = lerpEuler(a, b, t);
    return { angles, matrix: eulerToMatrix(angles) };
  }

  const quat = slerp(eulerToQuat(a), eulerToQuat(b), t);
  const matrix = quatToMatrix(quat);
  // Use the exact keyframe angles at the ends: one orientation can be
  // written with several Euler triples.
  const angles = t <= 0 ? [...a] : t >= 1 ? [...b] : matrixToEuler(matrix);
  return { angles, matrix };
}

// Nose-tip path and total rotation travelled for one method.
export function measurePath(method, a, b, point, steps = 200) {
  const points = [];
  let travelled = 0;
  let previous = null;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const quat = method === "euler"
      ? eulerToQuat(lerpEuler(a, b, t))
      : slerp(eulerToQuat(a), eulerToQuat(b), t);
    if (previous) travelled += quatAngle(previous, quat);
    previous = quat;
    points.push(transformPoint(quatToMatrix(quat), point));
  }
  return { points, travelled };
}

/* ---------- Scene ---------- */

export const COLORS = {
  yaw: [0.29, 0.87, 0.5],
  pitch: [0.97, 0.44, 0.44],
  roll: [0.38, 0.65, 0.98],
  lost: [0.94, 0.55, 0.99],
  lerp: [0.98, 0.57, 0.24],
  slerp: [0.13, 0.83, 0.93],
};

// Nose tip in airplane coordinates.
export const NOSE = [0, 0, 1.32];

export class GimbalScene {
  constructor(renderer) {
    this.renderer = renderer;

    const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
    const upload = (data) => renderer.createMesh(data);

    this.meshes = {
      plane: upload(airplaneMesh()),
      outer: upload(gimbalMesh(X, Y, 2.4, Y, 2.75, COLORS.yaw)),
      middle: upload(gimbalMesh(X, Z, 2.05, X, 2.4, COLORS.pitch)),
      inner: upload(gimbalMesh(Y, Z, 1.7, Z, 2.05, COLORS.roll)),
      // Struts that fix the airplane to the inner ring.
      struts: upload(dashedRodMesh(Y, 0.18, 1.7, 0.022, [0.7, 0.73, 0.8], 1)),
      yawAxis: upload(dashedRodMesh(Y, 2.75, 3.65, 0.025, COLORS.yaw, 4)),
      pitchAxis: upload(dashedRodMesh(X, 2.45, 3.35, 0.025, COLORS.pitch, 4)),
      // The roll rod is thicker and shorter, so both stay visible when aligned.
      rollAxis: upload(dashedRodMesh(Z, 2.1, 3.1, 0.05, COLORS.roll, 3)),
      lost: upload(arrowMesh([0, 0, 0], [0, 0, 3.4], 0.045, COLORS.lost)),
      stand: upload(standMesh()),
      worldAxes: upload(worldAxesMesh()),
      grid: upload(gridMesh()),
    };
  }

  // Turn the current state into a list of draw items and 3D text labels.
  // state = { angles (radians), show: {...}, ghost: { matrix, color } | null }
  build(state) {
    const m = this.meshes;
    const frames = gimbalFrames(state.angles);
    const lock = Math.abs(Math.cos(state.angles[1]));  // 0 means locked
    const glow = Math.max(0, 1 - lock / 0.26);         // fades in near lock
    const items = [];
    const labels = [];
    const draw = (mesh, model, extra = {}) => items.push({ mesh, model, ...extra });

    if (state.show.world) {
      draw(m.grid, null, { pipeline: "lines" });
      draw(m.worldAxes, null);
      const origin = [-3.4, -3.15, -3.4];
      labels.push(
        { text: "X", at: add(origin, [1.5, 0, 0]), color: COLORS.pitch },
        { text: "Y", at: add(origin, [0, 1.5, 0]), color: COLORS.yaw },
        { text: "Z", at: add(origin, [0, 0, 1.5]), color: COLORS.roll });
    }

    if (state.show.plane) draw(m.plane, frames.inner);

    if (state.show.gimbals) {
      draw(m.stand, null);
      draw(m.outer, frames.outer, { glow });
      draw(m.middle, frames.middle);
      draw(m.inner, frames.inner, { glow });
      draw(m.struts, frames.inner);
    }

    if (state.show.axes) {
      draw(m.yawAxis, frames.outer, { glow: 0.5 });
      draw(m.pitchAxis, frames.middle, { glow: 0.5 });
      draw(m.rollAxis, frames.inner, { glow: 0.5 });

      const tips = [
        [frames.outer, [0, 3.9, 0]],
        [frames.middle, [3.6, 0, 0]],
        [frames.inner, [0, 0, 3.35]],
      ];
      ["yaw", "pitch", "roll"].forEach((name, i) => labels.push({
        text: `${name} axis`,
        color: COLORS[name],
        at: transformPoint(...tips[i]),
      }));

      // The direction that no angle rate can produce at lock is
      // yawAxis x pitchAxis = (yaw frame) * (0, 0, -1).
      if (glow > 0) {
        const flip = rotationY(Math.PI);   // turns +Z into -Z
        draw(m.lost, multiply(frames.outer, flip), { glow: 0.8 });
        labels.push({
          text: lock < 0.02 ? "lost direction" : "weak direction",
          color: COLORS.lost,
          at: transformPoint(frames.outer, [0, 0, -3.65]),
        });
      }
    }

    // Transparent objects go last so they blend over the opaque ones.
    if (state.ghost) {
      draw(m.plane, state.ghost.matrix, {
        pipeline: "ghost", alpha: 0.35, tint: state.ghost.color, tintMix: 0.85,
      });
    }

    return { items, labels };
  }
}
