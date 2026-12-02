// Mesh generation for the gimbal lock scene.
//
// Every mesh is a flat Float32Array of vertices. Each vertex is
// position (3 floats) + normal (3 floats) + color (3 floats).

export const FLOATS_PER_VERTEX = 9;

/* ---------- Small 3D vector helpers (plain [x, y, z] arrays) ---------- */

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const normalize = (a) => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/* ---------- Primitive builders (push vertices into an array) ---------- */

function pushVertex(out, position, normal, color) {
  out.push(...position, ...normal, ...color);
}

// Flat-shaded triangle: the normal comes from the cross product of two edges.
function triangle(out, a, b, c, color) {
  const normal = normalize(cross(sub(b, a), sub(c, a)));
  for (const p of [a, b, c]) pushVertex(out, p, normal, color);
}

function quad(out, a, b, c, d, color) {
  triangle(out, a, b, c, color);
  triangle(out, a, c, d, color);
}

// Two unit vectors that are perpendicular to direction d and to each other.
function basis(d) {
  const helper = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = normalize(cross(helper, d));
  return [u, cross(d, u)];
}

// Cone frustum from point p0 (radius r0) to point p1 (radius r1), with end caps.
function frustum(out, p0, p1, r0, r1, color, sides = 20) {
  const axis = sub(p1, p0);
  const length = Math.hypot(...axis);
  const d = normalize(axis);
  const [u, v] = basis(d);
  const slope = (r0 - r1) / length;   // tilts the side normals on cones

  const ring = (i) => {
    const t = (i / sides) * 2 * Math.PI;
    return add(scale(u, Math.cos(t)), scale(v, Math.sin(t)));
  };

  for (let i = 0; i < sides; i++) {
    const a = ring(i);
    const b = ring(i + 1);
    const a0 = add(p0, scale(a, r0)), b0 = add(p0, scale(b, r0));
    const a1 = add(p1, scale(a, r1)), b1 = add(p1, scale(b, r1));
    const na = normalize(add(a, scale(d, slope)));
    const nb = normalize(add(b, scale(d, slope)));

    // side wall
    pushVertex(out, a0, na, color); pushVertex(out, b0, nb, color); pushVertex(out, b1, nb, color);
    pushVertex(out, a0, na, color); pushVertex(out, b1, nb, color); pushVertex(out, a1, na, color);

    // end caps (skipped when the radius is zero, e.g. at a cone tip)
    if (r0 > 0) triangle(out, p0, b0, a0, color);
    if (r1 > 0) triangle(out, p1, a1, b1, color);
  }
}

// Torus of radius R (tube radius r) lying in the plane spanned by unit vectors u and v.
function torus(out, u, v, R, r, color, segments = 96, sides = 14) {
  const w = cross(u, v);

  const point = (i, j) => {
    const a = (i / segments) * 2 * Math.PI;
    const b = (j / sides) * 2 * Math.PI;
    const radial = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
    const normal = add(scale(radial, Math.cos(b)), scale(w, Math.sin(b)));
    return [add(scale(radial, R), scale(normal, r)), normal];
  };

  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < sides; j++) {
      const q = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
      for (const k of [0, 1, 2, 0, 2, 3]) pushVertex(out, q[k][0], q[k][1], color);
    }
  }
}

// Straight arrow: a cylinder shaft with a cone head.
function arrow(out, from, to, radius, color) {
  const d = normalize(sub(to, from));
  const neck = sub(to, scale(d, radius * 7));
  frustum(out, from, neck, radius, radius, color, 12);
  frustum(out, neck, to, radius * 3, 0, color, 16);
}

// Dashed double-ended rod along a unit direction, passing through the origin.
function dashedRod(out, dir, inner, outer, radius, color, dashes = 5) {
  const step = (outer - inner) / dashes;
  for (const sign of [-1, 1]) {
    for (let i = 0; i < dashes; i++) {
      const start = inner + i * step;
      frustum(out, scale(dir, sign * start), scale(dir, sign * (start + step * 0.65)),
              radius, radius, color, 10);
    }
  }
}

// Thin solid made by extruding a convex polygon outline up and down by `offset`.
function slab(out, outline, offset, color) {
  const top = outline.map((p) => add(p, offset));
  const bottom = outline.map((p) => sub(p, offset));

  // convex fan caps
  for (let i = 1; i + 1 < outline.length; i++) {
    triangle(out, top[0], top[i], top[i + 1], color);
    triangle(out, bottom[0], bottom[i + 1], bottom[i], color);
  }

  // side walls
  outline.forEach((_, i) => {
    const j = (i + 1) % outline.length;
    quad(out, bottom[i], bottom[j], top[j], top[i], color);
  });
}

// Run a builder that pushes into an array and return the result as a Float32Array.
function toMesh(builder, ...args) {
  const out = [];
  builder(out, ...args);
  return new Float32Array(out);
}

/* ---------- Meshes used by the scene ---------- */

// Toy airplane: nose along +Z, up along +Y, left wing along +X.
export function airplaneMesh() {
  const out = [];
  const body = [0.86, 0.88, 0.93];
  const wing = [0.95, 0.62, 0.18];
  const dark = [0.16, 0.2, 0.32];
  const tail = [0.86, 0.25, 0.3];

  frustum(out, [0, 0, -0.75], [0, 0, 0.75], 0.2, 0.2, body);        // fuselage
  frustum(out, [0, 0, 0.75], [0, 0, 1.3], 0.2, 0, tail);            // nose cone
  frustum(out, [0, 0, -1.2], [0, 0, -0.75], 0.07, 0.2, body);       // rear cone
  frustum(out, [0, 0.13, 0.35], [0, 0.13, 0.76], 0.12, 0.04, dark); // cockpit

  for (const s of [-1, 1]) {
    // main wing
    slab(out, [[0, -0.03, 0.4], [s * 1.35, -0.03, -0.18],
               [s * 1.35, -0.03, -0.42], [0, -0.03, -0.22]], [0, 0.025, 0], wing);
    // horizontal stabilizer
    slab(out, [[0, 0.02, -0.75], [s * 0.58, 0.02, -1.08],
               [s * 0.58, 0.02, -1.22], [0, 0.02, -1.13]], [0, 0.02, 0], wing);
    // engine under the wing
    frustum(out, [s * 0.52, -0.17, -0.18], [s * 0.52, -0.17, 0.28], 0.085, 0.11, dark);
  }

  // vertical tail fin
  slab(out, [[0, 0.1, -0.68], [0, 0.72, -1.14], [0, 0.72, -1.28],
             [0, 0.06, -1.17]], [0.022, 0, 0], tail);

  return new Float32Array(out);
}

// One gimbal ring: a torus in the plane (u, v) plus two pins along `pin`.
export function gimbalMesh(u, v, radius, pin, reach, color) {
  const out = [];
  torus(out, u, v, radius, 0.065, color);
  for (const s of [-1, 1]) {
    // pin sticking out of the ring
    frustum(out, scale(pin, s * radius), scale(pin, s * reach), 0.05, 0.05,
            [0.82, 0.84, 0.88]);
    // bearing hub where the pin meets the ring
    frustum(out, scale(pin, s * (radius - 0.1)), scale(pin, s * (radius + 0.1)),
            0.11, 0.11, color);
  }
  return new Float32Array(out);
}

// Pedestal that holds the fixed (world) end of the yaw pivot.
export function standMesh() {
  const out = [];
  const color = [0.38, 0.42, 0.52];
  frustum(out, [0, -3.1, 0], [0, -2.72, 0], 0.07, 0.07, color);
  frustum(out, [0, -3.2, 0], [0, -3.08, 0], 0.9, 0.75, color, 40);
  return new Float32Array(out);
}

// World reference axes drawn near one corner of the floor.
export function worldAxesMesh() {
  const out = [];
  const origin = [-3.4, -3.15, -3.4];
  arrow(out, origin, add(origin, [1.3, 0, 0]), 0.03, [0.97, 0.44, 0.44]);
  arrow(out, origin, add(origin, [0, 1.3, 0]), 0.03, [0.29, 0.87, 0.5]);
  arrow(out, origin, add(origin, [0, 0, 1.3]), 0.03, [0.38, 0.65, 0.98]);
  return new Float32Array(out);
}

// Floor grid as a list of line segments (two vertices per line).
export function gridMesh(half = 4, y = -3.2) {
  const out = [];
  const color = [0.2, 0.26, 0.4];
  for (let i = -half; i <= half; i++) {
    const endpoints = [[i, y, -half], [i, y, half], [-half, y, i], [half, y, i]];
    for (const p of endpoints) pushVertex(out, p, [0, 1, 0], color);
  }
  return new Float32Array(out);
}

export const arrowMesh = (...args) => toMesh(arrow, ...args);
export const dashedRodMesh = (...args) => toMesh(dashedRod, ...args);
