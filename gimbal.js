// Gimbal lock logic: rotation math, Euler-angle interpolation,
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

/* ---------- Keyframe interpolation ---------- */

// Linear interpolation (LERP) of each Euler angle on its own.
const lerpEuler = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// Orientation at parameter t between keyframes a and b. Angles are in radians.
export function sampleOrientation(a, b, t) {
  const angles = lerpEuler(a, b, t);
  return { angles, matrix: eulerToMatrix(angles) };
}

/* ---------- Scene ---------- */

export const COLORS = {
  yaw: [0.29, 0.87, 0.5],
  pitch: [0.97, 0.44, 0.44],
  roll: [0.38, 0.65, 0.98],
  lost: [0.94, 0.55, 0.99],
};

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
  // state = { angles (radians), show: {...} }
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

    return { items, labels };
  }
}
