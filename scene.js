/*
 *   outer  (yaw)   : XY plane, turns about Y
 *   middle (pitch) : XZ plane, turns about X
 *   inner  (roll)  : YZ plane, turns about Z
*/

App.Scene = class {
  static COLORS = {
    yaw: [0.29, 0.87, 0.5], pitch: [0.97, 0.44, 0.44], roll: [0.38, 0.65, 0.98],
    lost: [0.94, 0.55, 0.99], lerp: [0.98, 0.57, 0.24], slerp: [0.13, 0.83, 0.93] };
  static NOSE = [0, 0, 1.32];    // nose tip in airplane coordinates

  constructor(renderer) {
    this.renderer = renderer;
    const G = App.geometry, C = App.Scene.COLORS;
    const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
    const mesh = (data) => renderer.createMesh(data);
    this.meshes = {
      plane: mesh(G.airplane()),
      outer: mesh(G.gimbal(X, Y, 2.4, Y, 2.75, C.yaw)),
      middle: mesh(G.gimbal(X, Z, 2.05, X, 2.4, C.pitch)),
      inner: mesh(G.gimbal(Y, Z, 1.7, Z, 2.05, C.roll)),
      // Struts that fix the airplane to the inner ring.
      struts: mesh(G.dashedRod(Y, 0.18, 1.7, 0.022, [0.7, 0.73, 0.8], 1)),
      // Roll rod is thicker and shorter, so both stay visible when aligned.
      yawAxis: mesh(G.dashedRod(Y, 2.75, 3.65, 0.025, C.yaw, 4)),
      pitchAxis: mesh(G.dashedRod(X, 2.45, 3.35, 0.025, C.pitch, 4)),
      rollAxis: mesh(G.dashedRod(Z, 2.1, 3.1, 0.05, C.roll, 3)),
      lost: mesh(G.arrow([0, 0, 0], [0, 0, 3.4], 0.045, C.lost)),
      stand: mesh(G.stand()),
      worldAxes: mesh(G.worldAxes()),
      grid: mesh(G.grid()),
    };
  }

  
  build(state) {
    const M = App.math, m = this.meshes, C = App.Scene.COLORS;
    const frames = M.gimbalFrames(state.angles);
    const lock = Math.abs(Math.cos(state.angles[1]));     // 0 means locked
    const glow = Math.max(0, 1 - lock / 0.26);            // fades in near lock
    const items = [], labels = [];
    const draw = (mesh, model, extra = {}) => items.push({ mesh, model, ...extra });

    if (state.show.world) {
      draw(m.grid, null, { pipeline: "lines" });
      draw(m.worldAxes, null);
      const o = [-3.4, -3.15, -3.4];
      labels.push({ text: "X", at: M.add(o, [1.5, 0, 0]), color: C.pitch },
                  { text: "Y", at: M.add(o, [0, 1.5, 0]), color: C.yaw },
                  { text: "Z", at: M.add(o, [0, 0, 1.5]), color: C.roll });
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
      const tips = [[frames.outer, [0, 3.9, 0]], [frames.middle, [3.6, 0, 0]],
                    [frames.inner, [0, 0, 3.35]]];
      ["yaw", "pitch", "roll"].forEach((name, i) => labels.push(
        { text: `${name} axis`, color: C[name], at: M.transformPoint(...tips[i]) }));
      // The direction that no angle rate can produce at lock is
      // yawAxis x pitchAxis = (yaw frame) * (0, 0, -1).
      if (glow > 0) {
        const flip = M.rotationY(Math.PI);                // turns +Z into -Z
        draw(m.lost, M.multiply(frames.outer, flip), { glow: 0.8 });
        labels.push({ text: lock < 0.02 ? "lost direction" : "weak direction",
                      color: C.lost, at: M.transformPoint(frames.outer, [0, 0, -3.65]) });
      }
    }

    // Transparent objects go last so they blend over the opaque ones.
    if (state.ghost) {
      draw(m.plane, state.ghost.matrix, { pipeline: "ghost", alpha: 0.35,
           tint: state.ghost.color, tintMix: 0.85 });
    }
    return { items, labels };
  }
};
