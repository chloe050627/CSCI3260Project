/*
 * CSCI3260 Project - Gimbal Lock Visualizer
 * File    : js/animation.js
 * Purpose : Keyframe interpolation (Euler LERP vs quaternion SLERP) and the
 *           wiggle test. Pure logic: no DOM or GPU calls.

"use strict";
window.App = window.App || {};
 */
App.animation = (() => {
  const M = App.math;

  /** Linear interpolation of each Euler angle on its own. */
  const lerpEuler = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

  /** Orientation at parameter t for either method (angles in radians). */
  function sample(method, a, b, t) {
    if (method === "euler") {
      const angles = lerpEuler(a, b, t);
      return { angles, matrix: M.eulerToMatrix(angles) };
    }
    const quat = M.slerp(M.eulerToQuat(a), M.eulerToQuat(b), t);
    const matrix = M.quatToMatrix(quat);
    // Use the exact keyframe angles at the ends: one orientation can be
    // written with several Euler triples.
    const angles = t <= 0 ? [...a] : t >= 1 ? [...b] : M.matrixToEuler(matrix);
    return { angles, matrix };
  }

  /** Nose-tip path and total rotation travelled for one method. */
  function measurePath(method, a, b, point, steps = 200) {
    const points = [];
    let travelled = 0, previous = null;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const quat = method === "euler"
        ? M.eulerToQuat(lerpEuler(a, b, t))
        : M.slerp(M.eulerToQuat(a), M.eulerToQuat(b), t);
      if (previous) travelled += M.quatAngle(previous, quat);
      previous = quat;
      points.push(M.transformPoint(M.quatToMatrix(quat), point));
    }
    return { points, travelled };
  }

  return { sample, measurePath };
})();
