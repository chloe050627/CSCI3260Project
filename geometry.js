App.geometry = (() => {
  const M = App.math;
  const FLOATS_PER_VERTEX = 9;
  const TUBE_SIDES = 6;

  const vertex = (out, p, n, c) => out.push(...p, ...n, ...c);

  // Flat-shaded triangle; the normal comes from the edge cross product
  function triangle(out, a, b, c, color) {
    const n = M.normalize(M.cross(M.sub(b, a), M.sub(c, a)));
    for (const p of [a, b, c]) vertex(out, p, n, color);
  }
  function quad(out, a, b, c, d, color) {
    triangle(out, a, b, c, color);
    triangle(out, a, c, d, color);
  }

  // Two unit vectors that are perpendicular to direction d and each other. 
  function basis(d) {
    const helper = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = M.normalize(M.cross(helper, d));
    return [u, M.cross(d, u)];
  }

  // Cone frustum from point p0 (radius r0) to p1 (radius r1), with caps. 
  function frustum(out, p0, p1, r0, r1, color, sides = 20) {
    const axis = M.sub(p1, p0);
    const length = Math.hypot(...axis);
    const d = M.normalize(axis);
    const [u, v] = basis(d);
    const slope = (r0 - r1) / length;   // tilts the side normals on cones
    const ring = (i) => {
      const t = (i / sides) * 2 * Math.PI;
      return M.add(M.scale(u, Math.cos(t)), M.scale(v, Math.sin(t)));
    };
    for (let i = 0; i < sides; i++) {
      const a = ring(i), b = ring(i + 1);
      const a0 = M.add(p0, M.scale(a, r0)), b0 = M.add(p0, M.scale(b, r0));
      const a1 = M.add(p1, M.scale(a, r1)), b1 = M.add(p1, M.scale(b, r1));
      const na = M.normalize(M.add(a, M.scale(d, slope)));
      const nb = M.normalize(M.add(b, M.scale(d, slope)));
      vertex(out, a0, na, color); vertex(out, b0, nb, color); vertex(out, b1, nb, color);
      vertex(out, a0, na, color); vertex(out, b1, nb, color); vertex(out, a1, na, color);
      if (r0 > 0) triangle(out, p0, b0, a0, color);
      if (r1 > 0) triangle(out, p1, a1, b1, color);
    }
  }

  // Torus of radius R in the plane spanned by unit vectors u and v. 
  function torus(out, u, v, R, r, color, segments = 96, sides = 14) {
    const w = M.cross(u, v);
    const point = (i, j) => {
      const a = (i / segments) * 2 * Math.PI, b = (j / sides) * 2 * Math.PI;
      const radial = M.add(M.scale(u, Math.cos(a)), M.scale(v, Math.sin(a)));
      const n = M.add(M.scale(radial, Math.cos(b)), M.scale(w, Math.sin(b)));
      return [M.add(M.scale(radial, R), M.scale(n, r)), n];
    };
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < sides; j++) {
        const q = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
        for (const k of [0, 1, 2, 0, 2, 3]) vertex(out, q[k][0], q[k][1], color);
      }
    }
  }

  // Straight arrow: cylinder shaft plus cone head. 
  function arrow(out, from, to, radius, color) {
    const d = M.normalize(M.sub(to, from));
    const neck = M.sub(to, M.scale(d, radius * 7));
    frustum(out, from, neck, radius, radius, color, 12);
    frustum(out, neck, to, radius * 3, 0, color, 16);
  }

  //dashed double-ended rod along a unit direction, through the origin. 
  function dashedRod(out, dir, inner, outer, radius, color, dashes = 5) {
    const step = (outer - inner) / dashes;
    for (const sign of [-1, 1]) {
      for (let i = 0; i < dashes; i++) {
        const s = inner + i * step;
        frustum(out, M.scale(dir, sign * s), M.scale(dir, sign * (s + step * 0.65)),
                radius, radius, color, 10);
      }
    }
  }

  //thin solid made from a polygon outline extruded along `offset`. 
  function slab(out, outline, offset, color) {
    const top = outline.map((p) => M.add(p, offset));
    const bottom = outline.map((p) => M.sub(p, offset));
    for (let i = 1; i + 1 < outline.length; i++) {      // convex fan caps
      triangle(out, top[0], top[i], top[i + 1], color);
      triangle(out, bottom[0], bottom[i + 1], bottom[i], color);
    }
    outline.forEach((_, i) => {                          // side walls
      const j = (i + 1) % outline.length;
      quad(out, bottom[i], bottom[j], top[j], top[i], color);
    });
  }

  // Toy airplane: nose along +Z, up along +Y, left wing along +X. 
  function airplane() {
    const out = [];
    const body = [0.86, 0.88, 0.93], wing = [0.95, 0.62, 0.18];
    const dark = [0.16, 0.2, 0.32], tail = [0.86, 0.25, 0.3];
    frustum(out, [0, 0, -0.75], [0, 0, 0.75], 0.2, 0.2, body);   // fuselage
    frustum(out, [0, 0, 0.75], [0, 0, 1.3], 0.2, 0, tail);       // nose cone
    frustum(out, [0, 0, -1.2], [0, 0, -0.75], 0.07, 0.2, body);  // rear cone
    frustum(out, [0, 0.13, 0.35], [0, 0.13, 0.76], 0.12, 0.04, dark); // cockpit
    for (const s of [-1, 1]) {
      slab(out, [[0, -0.03, 0.4], [s * 1.35, -0.03, -0.18],
                 [s * 1.35, -0.03, -0.42], [0, -0.03, -0.22]], [0, 0.025, 0], wing);
      slab(out, [[0, 0.02, -0.75], [s * 0.58, 0.02, -1.08],
                 [s * 0.58, 0.02, -1.22], [0, 0.02, -1.13]], [0, 0.02, 0], wing);
      frustum(out, [s * 0.52, -0.17, -0.18], [s * 0.52, -0.17, 0.28],
              0.085, 0.11, dark);                                
    }
    slab(out, [[0, 0.1, -0.68], [0, 0.72, -1.14], [0, 0.72, -1.28],
               [0, 0.06, -1.17]], [0.022, 0, 0], tail);          
    return new Float32Array(out);
  }

  function gimbal(u, v, radius, pin, reach, color) {
    const out = [];
    torus(out, u, v, radius, 0.065, color);
    for (const s of [-1, 1]) {
      frustum(out, M.scale(pin, s * radius), M.scale(pin, s * reach), 0.05, 0.05,
              [0.82, 0.84, 0.88]);
      frustum(out, M.scale(pin, s * (radius - 0.1)), M.scale(pin, s * (radius + 0.1)),
              0.11, 0.11, color);                                // bearing hub
    }
    return new Float32Array(out);
  }

  // Pedestal that holds the fixed (world) end of the yaw pivot.
  function stand() {
    const out = [], c = [0.38, 0.42, 0.52];
    frustum(out, [0, -3.1, 0], [0, -2.72, 0], 0.07, 0.07, c);
    frustum(out, [0, -3.2, 0], [0, -3.08, 0], 0.9, 0.75, c, 40);
    return new Float32Array(out);
  }

  // World reference axes drawn near one corner of the floor. 
  function worldAxes() {
    const out = [], o = [-3.4, -3.15, -3.4];
    arrow(out, o, M.add(o, [1.3, 0, 0]), 0.03, [0.97, 0.44, 0.44]);
    arrow(out, o, M.add(o, [0, 1.3, 0]), 0.03, [0.29, 0.87, 0.5]);
    arrow(out, o, M.add(o, [0, 0, 1.3]), 0.03, [0.38, 0.65, 0.98]);
    return new Float32Array(out);
  }

  function grid(half = 4, y = -3.2) {
    const out = [], c = [0.2, 0.26, 0.4];
    for (let i = -half; i <= half; i++) {
      for (const p of [[i, y, -half], [i, y, half], [-half, y, i], [half, y, i]]) {
        vertex(out, p, [0, 1, 0], c);
      }
    }
    return new Float32Array(out);
  }

  
  function tube(points, radius, color, sides = TUBE_SIDES) {
    const out = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const step = M.sub(points[i + 1], points[i]);
      if (Math.hypot(...step) < 1e-5) continue;      // skip repeated points
      const [u, v] = basis(M.normalize(step));
      const normal = (k) => {
        const t = (k / sides) * 2 * Math.PI;
        return M.add(M.scale(u, Math.cos(t)), M.scale(v, Math.sin(t)));
      };
      for (let k = 0; k < sides; k++) {
        const n0 = normal(k), n1 = normal(k + 1);
        const corner = (p, n) => [M.add(p, M.scale(n, radius)), n];
        const q = [corner(points[i], n0), corner(points[i], n1),
                   corner(points[i + 1], n1), corner(points[i + 1], n0)];
        for (const j of [0, 1, 2, 0, 2, 3]) vertex(out, q[j][0], q[j][1], color);
      }
    }
    return new Float32Array(out);
  }

  // Build helper for meshes made from a single primitive. 
  function build(fn, ...args) {
    const out = [];
    fn(out, ...args);
    return new Float32Array(out);
  }

  return { FLOATS_PER_VERTEX, TUBE_SIDES, airplane, gimbal, stand, worldAxes, grid, tube,
           arrow: (...a) => build(arrow, ...a),
           dashedRod: (...a) => build(dashedRod, ...a) };
})();