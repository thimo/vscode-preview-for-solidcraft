// The camera of the 3D model. It turns, snaps and glides the way SolidCraft's own camera does. This file has no
// drawing in it, so that it can be tested with Node.
//
// A camera looks at `target` with three directions of length 1: `r` to the right of the screen, `u` up and `b` towards
// the viewer. `w` and `h` are half the width and height that are fitted in the tab, in units of the model. Z is up.
const ScCamera = (() => {
  const QUARTER = Math.PI / 2;
  const TURN_PER_PIXEL = 0.008;
  const SECONDS = 0.5;

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const add = (a, b, by = 1) => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by];
  const unit = (a) => {
    const length = Math.hypot(...a) || 1;
    return [a[0] / length, a[1] / length, a[2] / length];
  };
  const about = (v, axis, angle) => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return add(add(v.map((n) => n * c), cross(axis, v), s), axis, dot(axis, v) * (1 - c));
  };
  const clamp = (n, low, high) => Math.max(low, Math.min(high, n));

  /** The directions of a level camera: `yaw` 0 stands at the front, and `pitch` is the height above the horizon. */
  function level(yaw, pitch) {
    const [ca, sa, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    return { r: [ca, sa, 0], u: [-sp * sa, sp * ca, cp], b: [cp * sa, -cp * ca, sp] };
  }

  const isLevel = ({ r, u }) => Math.abs(r[2]) < 1e-6 && u[2] > -1e-6;
  const anglesOf = ({ r, b }) => [Math.atan2(r[1], r[0]), Math.asin(clamp(b[2], -1, 1))];

  /** Turns all directions of `d` around `axis`, and squares them up so that small errors do not add up. */
  function turned(d, axis, angle) {
    const b = unit(about(d.b, axis, angle));
    const u = unit(cross(b, about(d.r, axis, angle)));
    return { r: cross(u, b), u, b };
  }

  /** The directions after a drag of `dx` and `dy` pixels. With `free` the model also turns over the top. */
  function dragged(d, dx, dy, free) {
    if (!free) {
      // The angle comes from the direction to the viewer unless that is straight up or down.
      const yaw = Math.hypot(d.b[0], d.b[1]) > 1e-6 ? Math.atan2(d.b[0], -d.b[1]) : anglesOf(d)[0];
      const limit = QUARTER - 1e-4;
      return level(yaw - dx * TURN_PER_PIXEL, clamp(anglesOf(d)[1] + dy * TURN_PER_PIXEL, -limit, limit));
    }
    const angle = Math.hypot(dx, dy) * TURN_PER_PIXEL;
    return angle ? turned(d, unit(add(d.r.map((n) => -n * dy), d.u, -dx)), angle) : d;
  }

  /** The nearest of the 26 straight and diagonal views to `d`. `shown` is the view on screen, kept when it is close. */
  function snapped(d, shown) {
    let best = null;
    for (let i = 0; i < 27; i++) {
      const way = [(i % 3) - 1, (Math.floor(i / 3) % 3) - 1, Math.floor(i / 9) - 1];
      if (i !== 13 && (!best || dot(unit(way), d.b) > dot(best, d.b) + 1e-9)) {
        best = unit(way);
      }
    }
    if (shown && dot(shown.b, d.b) + 0.025 >= dot(best, d.b)) {
      best = shown.b;
    }
    const flat = Math.hypot(best[0], best[1]) < 1e-9;
    const base = level(flat ? 0 : Math.atan2(best[0], -best[1]), Math.asin(clamp(best[2], -1, 1)));
    const score = (c) => dot(c.r, d.r) + dot(c.u, d.u);
    return [0, 1, 2, 3].map((n) => turned(base, base.b, n * QUARTER)).reduce((a, c) => (score(c) > score(a) ? c : a));
  }

  /** `camera` with the directions `d` and the point `pivot` at the same place on screen. */
  function around(camera, d, pivot) {
    const from = add(pivot, camera.target, -1);
    let target = pivot;
    for (const key of ['r', 'u', 'b']) {
      target = add(target, d[key], -dot(from, camera[key]));
    }
    return { ...camera, ...d, target };
  }

  /**
   * `camera` after the step from `before` to `after` of another camera, which turned around `pivot` and can lie on its side.
   * The result is always level, and is the other camera itself when that one is level. Otherwise, a roll of the other camera
   * only counts from above and below, where it is a turn around the vertical axis.
   */
  function levelStep(camera, before, after, pivot) {
    if (isLevel(after)) {
      return { ...camera, r: after.r, u: after.u, b: after.b, target: after.target };
    }
    const pitch = anglesOf(camera)[1];
    const roll = Math.atan2(dot(after.r, before.u), dot(after.u, before.u));
    const yaw = Math.atan2(dot(after.b, before.r), dot(after.b, before.b)) + roll * Math.sin(pitch);
    const tilt = Math.asin(clamp(dot(after.b, before.u), -1, 1));
    const moved = around(camera, dragged(camera, -yaw / TURN_PER_PIXEL, tilt / TURN_PER_PIXEL, false), pivot);
    // How far the pivot moved over the screen of the other camera.
    const shift = (key) => dot(add(pivot, after.target, -1), after[key]) - dot(add(pivot, before.target, -1), before[key]);
    return { ...moved, target: add(add(moved.target, moved.r, -shift('r')), moved.u, -shift('u')) };
  }

  /** A move from `from` to `to`: `at(seconds)` gives the camera, and `seconds` is how long the move takes. */
  function glide(from, to) {
    let turn;
    let directions;
    if (isLevel(from) && isLevel(to)) {
      const [a, c] = [anglesOf(from), anglesOf(to)];
      const yaw = ((((c[0] - a[0] + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
      turn = Math.max(Math.abs(yaw), Math.abs(c[1] - a[1]));
      directions = (t) => level(a[0] + yaw * t, a[1] + (c[1] - a[1]) * t);
    } else {
      // The one turn that brings the three directions of `from` to those of `to`.
      const keys = ['r', 'u', 'b'];
      const m = [0, 1, 2].map((i) => [0, 1, 2].map((j) => keys.reduce((sum, k) => sum + to[k][i] * from[k][j], 0)));
      turn = Math.acos(clamp((m[0][0] + m[1][1] + m[2][2] - 1) / 2, -1, 1));
      let axis = [m[2][1] - m[1][2], m[0][2] - m[2][0], m[1][0] - m[0][1]];
      if (Math.hypot(...axis) < 1e-6) {
        // Half a turn. Every column of m + 1 lies along the axis, and the longest is the most exact.
        axis = [0, 1, 2].map((j) => [0, 1, 2].map((i) => m[i][j] + (i === j ? 1 : 0)))
          .reduce((a, c) => (Math.hypot(...c) > Math.hypot(...a) ? c : a));
      }
      axis = unit(axis);
      directions = (t) => (turn ? turned(from, axis, turn * t) : from);
    }
    const seconds = SECONDS * clamp(turn / QUARTER, 1, 2);
    const at = (now) => {
      const part = clamp(now / seconds, 0, 1);
      if (part === 1) {
        return { ...to };
      }
      const t = part * part * (3 - 2 * part);
      return {
        ...directions(t),
        target: add(from.target, add(to.target, from.target, -1), t),
        w: from.w * (to.w / from.w) ** t,
        h: from.h * (to.h / from.h) ** t,
      };
    };
    return { to, seconds, at };
  }

  return { level, isLevel, anglesOf, turned, dragged, snapped, around, levelStep, glide, add, dot };
})();
if (typeof module !== 'undefined') {
  module.exports = ScCamera;
}
