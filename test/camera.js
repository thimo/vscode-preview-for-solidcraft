const assert = require('assert');
const test = require('node:test');
const { level, isLevel, anglesOf, turned, dragged, snapped, around, levelStep, glide, add, dot } = require('../camera.js');

const QUARTER = Math.PI / 2;
/** The number of pixels of a drag that turns a quarter. */
const QUARTER_DRAG = QUARTER / 0.008;
const HALF = Math.SQRT1_2;

const FRONT = level(0, 0);
const BACK = level(Math.PI, 0);
const TOP = level(0, QUARTER);
const ISO = level(Math.PI / 4, Math.asin(1 / Math.sqrt(3)));
/** A camera that does not stand upright. */
const TILTED = dragged(ISO, 300, 500, true);

const near = (values, expected, message, tolerance = 1e-9) =>
  expected.forEach((n, i) => assert(Math.abs(values[i] - n) < tolerance, `${message}: [${values}] is not [${expected}]`));
const sameDirections = (d, expected, message, tolerance) =>
  ['r', 'u', 'b'].forEach((k) => near(d[k], expected[k], `${message} ${k}`, tolerance));
/** The three directions have length 1, stand square to each other, and `b` points to the viewer. */
const square = (d, message) => {
  near([dot(d.r, d.r), dot(d.u, d.u), dot(d.b, d.b), dot(d.r, d.u), dot(d.u, d.b), dot(d.b, d.r)], [1, 1, 1, 0, 0, 0], message);
  near([d.r[1] * d.u[2] - d.r[2] * d.u[1], d.r[2] * d.u[0] - d.r[0] * d.u[2], d.r[0] * d.u[1] - d.r[1] * d.u[0]], d.b, message);
};
const at = (d) => ({ ...d, target: [0, 0, 0], w: 1, h: 1 });

test('a level camera has Z up, and stands at the front, the right and above', () => {
  near(FRONT.r, [1, 0, 0], 'front');
  near(FRONT.b, [0, -1, 0], 'front');
  near(level(QUARTER, 0).b, [1, 0, 0], 'right');
  near(TOP.u, [0, 1, 0], 'top');
  near(TOP.b, [0, 0, 1], 'top');
  [FRONT, BACK, TOP, ISO, level(-2, -1)].forEach((d) => square(d, 'level'));
});

test('isLevel() is true for an upright camera only', () => {
  [FRONT, BACK, TOP, ISO, level(1, -QUARTER)].forEach((d) => assert(isLevel(d)));
  assert(!isLevel(TILTED), 'rolled');
  assert(!isLevel(turned(FRONT, FRONT.b, Math.PI)), 'upside down');
});

test('anglesOf() gives the turn and the height of a camera', () => {
  near(anglesOf(level(1, 0.5)), [1, 0.5], 'angles');
  near(anglesOf(level(-2, -1.2)), [-2, -1.2], 'angles');
});

test('turned() turns all directions, and keeps them square after many turns', () => {
  sameDirections(turned(FRONT, [0, 0, 1], QUARTER), level(QUARTER, 0), 'around Z');
  let d = ISO;
  for (let i = 0; i < 20000; i++) {
    d = dragged(d, Math.sin(i) * 9, Math.cos(i * 1.7) * 7, true);
  }
  square(d, 'no drift');
});

test('a drag to the right shows the left side, and a drag down shows the top', () => {
  for (const free of [true, false]) {
    near(dragged(FRONT, QUARTER_DRAG, 0, free).b, [-1, 0, 0], `right, free ${free}`);
    near(dragged(FRONT, 0, QUARTER_DRAG, free).b, [0, 0, 1], `down, free ${free}`, 1e-3);
  }
  near(dragged(FRONT, 40, 0, true).b, dragged(FRONT, 40, 0, false).b, 'both styles sideways');
  near(dragged(FRONT, 0, 40, true).b, dragged(FRONT, 0, 40, false).b, 'both styles down');
  assert.strictEqual(dragged(FRONT, 0, 0, true), FRONT, 'a drag of nothing');
});

test('only a free drag goes over the top', () => {
  assert(dragged(FRONT, 0, 1.5 * QUARTER_DRAG, true).u[2] < 0);
  for (const dy of [1e4, -1e4]) {
    const d = dragged(FRONT, 0, dy, false);
    assert(Math.abs(d.b[2]) < 1 && d.u[2] > 0, `${dy}`);
  }
});

test('a fixed drag from straight above turns the way the camera was turned', () => {
  const d = dragged(level(1, QUARTER), 50, 0, false);
  near(anglesOf(d).slice(0, 1), [0.6], 'the turn is taken from the direction to the right', 1e-6);
  const yaw = dragged(level(1, -QUARTER), 0, 50, false);
  near(anglesOf(yaw), [1, -QUARTER + 0.4], 'from below', 1e-6);
});

test('a snapped drag goes to the nearest straight or diagonal view', () => {
  sameDirections(snapped(dragged(FRONT, 10, 8, true)), FRONT, 'front');
  sameDirections(snapped(dragged(ISO, 5, -6, true)), ISO, 'iso');
  near(snapped(level(0.7, 0.05)).b, [HALF, -HALF, 0], 'between two sides');
  // From above and below there are four ways to lie, and the one closest to the drag is used.
  for (const [pitch, turn] of [[QUARTER, 0.1], [-QUARTER, QUARTER + 0.1], [QUARTER, Math.PI - 0.2]]) {
    const expected = level(Math.round(turn / QUARTER) * QUARTER, pitch);
    sameDirections(snapped(level(turn, pitch)), expected, `pitch ${pitch}, turn ${turn}`);
  }
});

test('a snapped drag stays at the view on screen until another is clearly nearer', () => {
  // Halfway between the front and the diagonal view is 22.5 degrees.
  near(snapped(level(0.40, 0), FRONT).b, FRONT.b, 'a little past halfway');
  near(snapped(level(0.40, 0)).b, [HALF, -HALF, 0], 'without a view on screen');
  near(snapped(level(0.47, 0), FRONT).b, [HALF, -HALF, 0], 'further');
});

test('around() keeps the turning point at its place on screen', () => {
  const pivot = [3, -2, 5];
  const camera = { ...at(ISO), target: [1, 1, 1], w: 4, h: 3 };
  const moved = around(camera, dragged(ISO, 70, -33, true), pivot);
  const onScreen = (c) => ['r', 'u', 'b'].map((k) => dot(add(pivot, c.target, -1), c[k]));
  near(onScreen(moved), onScreen(camera), 'pivot');
  assert.deepStrictEqual([moved.w, moved.h], [4, 3]);
});

const PAIRS = {
  'front to back': [FRONT, BACK],
  'iso to top': [ISO, TOP],
  'tilted to front': [TILTED, FRONT],
  'upside down to front': [dragged(FRONT, 0, 2 * QUARTER_DRAG, true), FRONT],
  'half a turn around the viewing direction': [FRONT, turned(FRONT, FRONT.b, Math.PI)],
  'half a turn around a slanted axis': [TILTED, turned(TILTED, [0.6, 0, 0.8], Math.PI)],
  'no turn, level': [FRONT, FRONT],
  'no turn, tilted': [TILTED, TILTED],
};

test('a glide goes from one camera to the other through square directions', () => {
  for (const [name, [from, to]] of Object.entries(PAIRS)) {
    const move = glide(at(from), { ...at(to), target: [1, 2, 3], w: 4, h: 2 });
    assert(move.seconds >= 0.5 && move.seconds <= 1, name);
    sameDirections(move.at(0), from, `start of ${name}`, 1e-6);
    sameDirections(move.at(move.seconds * 0.99999), to, `end of ${name}`, 1e-3);
    for (const part of [0.25, 0.5, 0.75]) {
      square(move.at(move.seconds * part), name);
    }
    const half = move.at(move.seconds / 2);
    near([...half.target, half.w, half.h], [0.5, 1, 1.5, 2, Math.SQRT2], `middle of ${name}`);
    assert.deepStrictEqual(move.at(move.seconds + 1), move.to, name);
    assert.deepStrictEqual(move.at(-1).target, [0, 0, 0], name);
  }
});

test('a glide takes half a second for a quarter turn or less, and at most a second', () => {
  const seconds = (from, to) => glide(at(from), at(to)).seconds;
  near([seconds(FRONT, level(0.1, 0))], [0.5], 'small');
  near([seconds(FRONT, level(1.5 * QUARTER, 0))], [0.75], 'larger');
  near([seconds(FRONT, BACK)], [1], 'half a turn');
  near([seconds(TILTED, turned(TILTED, TILTED.u, 1.5 * QUARTER))], [0.75], 'tilted');
});

test('a glide between level cameras stays level and takes the short way around', () => {
  const move = glide(at(level(3, 0.2)), at(level(-3, 0.6)));
  const half = move.at(move.seconds / 2);
  assert(isLevel(half));
  // The short way from 3 to -3 radians goes through the back, and not through the front.
  near(half.b.slice(1, 2), [Math.cos(0.4)], 'back');
});

/** Turns another camera from `start` around its own direction `key` in small steps, and lets a level camera follow it. */
function follow(start, key, angle, other = start) {
  let [camera, before] = [at(start), at(other)];
  for (let step = 0; step < 100; step++) {
    const after = { ...before, ...turned(before, before[key], angle / 100) };
    camera = levelStep(camera, before, after, [0, 0, 0]);
    before = after;
  }
  return camera;
}

test('a level camera follows the turns of another camera, and stays level', () => {
  sameDirections(follow(FRONT, 'u', QUARTER), level(QUARTER, 0), 'to the right');
  sameDirections(follow(FRONT, 'r', -0.5), level(0, 0.5), 'up');
  sameDirections(follow(FRONT, 'r', -2), TOP, 'no further than above', 1e-3);
  sameDirections(follow(FRONT, 'b', 1), FRONT, 'a roll from the front does nothing');
  sameDirections(follow(level(0, QUARTER - 0.01), 'b', 1), level(1, QUARTER - 0.01), 'a roll from above turns', 1e-3);
  // The other camera lies on its side. A turn to the right on its screen is still a turn to the right.
  sameDirections(follow(ISO, 'u', 0.5, TILTED), follow(ISO, 'u', 0.5), 'from a tilted camera');
  assert(isLevel(follow(ISO, 'u', 3, TILTED)));
});

test('a level camera takes over another camera that is level', () => {
  const target = [1, 2, 3];
  for (const to of [FRONT, BACK, TOP]) {
    const moved = levelStep(at(ISO), at(TILTED), { ...at(to), target, w: 5 }, [0, 0, 0]);
    sameDirections(moved, to, 'directions');
    assert.deepStrictEqual([moved.target, moved.w], [target, 1]);
  }
});

test('a level camera moves over the screen as far as the other camera', () => {
  const before = { ...at(TILTED), target: [1, 2, 3] };
  const after = { ...before, target: add(add(before.target, TILTED.r, 2), TILTED.u, -1) };
  const moved = levelStep(at(FRONT), before, after, [5, 5, 5]);
  sameDirections(moved, FRONT, 'not turned');
  near([dot(moved.target, FRONT.r), dot(moved.target, FRONT.u)], [2, -1], 'moved');
  // While the other camera turns around the pivot, the pivot keeps its place on screen.
  const pivot = [0.5, -0.2, 0.3];
  const turning = { ...before, ...around(before, turned(TILTED, TILTED.u, 0.2), pivot) };
  const kept = levelStep(at(ISO), before, turning, pivot);
  near(['r', 'u'].map((k) => dot(add(pivot, kept.target, -1), kept[k])), ['r', 'u'].map((k) => dot(pivot, ISO[k])), 'pivot');
});
