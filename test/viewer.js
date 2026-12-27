// Runs viewer.js with the other scripts of the tab in the stand-in for the page, and reads the camera from what is sent to
// WebGL.
const assert = require('assert');
const test = require('node:test');
const ScCamera = require('../camera.js');
const ScControls = require('../controls.js');
const { openPage } = require('./support/page.js');
const { glb, faces, designBox } = require('./support/glb-file.js');

const [LEFT, MIDDLE, RIGHT] = [0, 1, 2];
const HALF = Math.SQRT1_2;
const THIRD = 1 / Math.sqrt(3);
// A cube of 20 units. In the tab of 800 by 600 pixels, its front view has 27 pixels per unit: 300 / 10 * 0.9.
const CUBE = glb([designBox([10, 10, 10])]);
const FRONT = { r: [1, 0, 0], u: [0, 0, 1], b: [0, -1, 0] };
const WAYS = { x: [1, 0, 0], '-x': [-1, 0, 0], y: [0, 1, 0], '-y': [0, -1, 0], z: [0, 0, 1], '-z': [0, 0, -1] };

function near(value, expected, message, tolerance = 1e-5) {
  const [a, b] = [[value].flat(), [expected].flat()];
  assert.strictEqual(a.length, b.length, message);
  b.forEach((n, i) => assert(Math.abs(a[i] - n) <= tolerance, `${message || ''} [${a}] is not [${b}]`));
}
const sameDirections = (camera, expected, message) => ['r', 'u', 'b'].forEach((k) => near(camera[k], expected[k], `${message || ''} ${k}`));

/** The controls when SolidCraft's settings cannot be read, without animation, and with these changes. */
const controls = (changes, chosen) => ({ ...ScControls.resolve(undefined, chosen), animate: false, smoothWheel: false, ...changes });

/** A page with a model, seen from the front unless `view` is null. */
async function open({ model = CUBE, changes, chosen, view = 'front', ...options } = {}) {
  const page = openPage(options);
  page.send({ controls: controls(changes, chosen) });
  await page.load(model);
  if (view === 'front') {
    clickTip(page, WAYS['-y']);
    page.settle();
  }
  page.posted.length = 0;
  return page;
}

/** The place in the page of the point `x` pixels to the right of and `y` above the middle of the tab. */
const at = (x, y) => ({ clientX: 410 + x, clientY: 320 - y });

const keys = (held = '') => ({
  shiftKey: held.includes('s'), ctrlKey: held.includes('c'), metaKey: held.includes('m'), altKey: held.includes('a'),
});

/** Drags with `button` and the keys `held`, `dx` pixels to the right and `dy` down. */
function drag(page, button, dx, dy, held, { steps = 1, end = 'pointerup' } = {}) {
  const canvas = page.byId('model');
  canvas.send('pointerdown', { button, ...at(0, 0), ...keys(held) });
  for (let step = 1; step <= steps; step++) {
    canvas.send('pointermove', { button, ...at((dx * step) / steps, (-dy * step) / steps), ...keys(held) });
  }
  canvas.send(end, { button, ...at(dx, -dy), ...keys(held) });
  page.settle();
}

/** A click on the tip of the axis widget that points in the direction `way`. */
function clickTip(page, way, camera = page.camera()) {
  const axes = page.byId('axes');
  const place = { clientX: 752 + ScCamera.dot(camera.r, way) * 32, clientY: 60 - ScCamera.dot(camera.u, way) * 32 };
  axes.send('pointerdown', place);
  axes.send('pointerup', place);
}

/** A turn of the mouse wheel: negative is forward. */
function roll(page, deltaY, { x = 0, y = 0, deltaX = 0, deltaMode = 0, held, time = 0 } = {}) {
  const event = page.byId('model').send('wheel', {
    deltaX, deltaY, deltaMode, wheelDeltaX: -Math.sign(deltaX) * 120, wheelDeltaY: -Math.sign(deltaY) * 120,
    timeStamp: time, ...at(x, y), ...keys(held),
  });
  assert(event.prevented, 'the tab does not scroll');
  page.settle();
}

/** Two fingers over a Mac trackpad. */
function slide(page, deltaX, deltaY, { x = 0, y = 0, held, time = 0 } = {}) {
  page.byId('model').send('wheel', {
    deltaX, deltaY, deltaMode: 0, wheelDeltaX: -3 * deltaX, wheelDeltaY: -3 * deltaY, timeStamp: time, ...at(x, y), ...keys(held),
  });
  page.settle();
}

/** How many times as large the model became. */
const zoomed = (before, after) => after.scale / before.scale;

/** The place in the model, in units from its middle along the screen, that is at `x`, `y` in the tab. */
const under = (camera, x, y) => [(x - camera.origin[0]) / camera.scale, (y - camera.origin[1]) / camera.scale];

// --- Loading ------------------------------------------------------------------------------------------------------

test('the tab says that it is ready, and shows nothing until a model or a picture arrives', () => {
  const page = openPage();
  assert.deepStrictEqual(page.posted, [{ ready: true }]);
  assert.deepStrictEqual(['model', 'around', 'picture'].map((id) => page.byId(id).hidden), [true, true, true]);
  page.settle();
  assert.strictEqual(page.gl.frames.length, 0);
});

test('the first model is fitted in the tab in the Iso view', async () => {
  const page = openPage({ pixels: 2 });
  await page.load(CUBE);
  const camera = page.camera();
  sameDirections(camera, { r: [HALF, HALF, 0], u: [-HALF * THIRD, HALF * THIRD, 2 * HALF * THIRD], b: [THIRD, -THIRD, THIRD] });
  // The outline of the cube in this view is 20 * sqrt(8 / 3) high.
  near(camera.scale, (300 / (10 * Math.sqrt(8 / 3))) * 0.9);
  near(camera.origin, [0, 0]);
  near(page.gl.frames.at(-1).depth, 0.99 / Math.hypot(10, 10, 10));
  assert.deepStrictEqual([page.byId('model').width, page.byId('model').height], [1600, 1200]);
  assert.deepStrictEqual(page.gl.frames.at(-1).viewport, [0, 0, 1600, 1200]);
  assert.deepStrictEqual(['model', 'around', 'picture', 'loading'].map((id) => page.byId(id).hidden), [false, false, true, true]);
});

test('a model that is not in the middle of the design is drawn in the middle of the tab', async () => {
  const page = await open({ model: glb([designBox([10, 10, 10], [100, -50, 30])]) });
  near(page.camera().origin, [0, 0]);
  near(page.camera().scale, 27);
  const [{ array }] = page.gl.frames.at(-1).draws;
  near(Math.max(...array.attributes[0].data), 10);
  near(array.attributes[1].data.length, 72);
});

test('a model that is seen edge-on still has a size', async () => {
  const flat = glb([faces([[-10, 0, -10], [-10, 0, 10], [10, 0, 10], [10, 0, -10]])]);
  const page = await open({ model: flat });
  near(page.camera().scale, 36, 'the width of 20 fits');
});

test('see-through bodies are drawn after the others, and the edge lines last', async () => {
  const model = glb([{ ...designBox([1, 1, 1]), material: 0 }, designBox([2, 2, 2])], {
    change: (json) => (json.materials = [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.5] } }]),
  });
  const page = await open({ model });
  const draws = page.gl.frames.at(-1).draws;
  assert.deepStrictEqual(draws.map((draw) => draw.mode), ['TRIANGLES', 'TRIANGLES', 'LINES', 'LINES']);
  const [solid, clear, lines] = draws;
  assert.deepStrictEqual([solid.color[3], solid.blend, solid.depthMask, solid.plain], [1, false, true, 0]);
  assert.deepStrictEqual([clear.color, clear.blend, clear.depthMask], [[1, 0, 0, 0.5], true, false]);
  assert(clear.offset[0] > solid.offset[0] && clear.offset[1] > solid.offset[1], 'the solid face is shown where a see-through one is in the same place');
  assert.deepStrictEqual([solid.count, lines.count, lines.plain], [36, 24, 1]);
  assert.deepStrictEqual(lines.color, [0.14, 0.16, 0.2, 0.85]);
  assert.strictEqual(page.gl.state.depthMask, false);
  page.byId('home').send('click');
  page.settle();
  assert.strictEqual(page.gl.frames.at(-1).draws[0].depthMask, true, 'the next frame writes the depth again');
});

test('the model is shown before its edge lines are worked out, one body at a time', async () => {
  const page = openPage();
  page.send({ model: 'm' });
  page.answer(glb([designBox([1, 1, 1]), designBox([1, 1, 1], [5, 0, 0])]));
  await page.promises();
  const lines = () => {
    page.settle();
    return page.gl.frames.at(-1).draws.filter((draw) => draw.mode === 'LINES').length;
  };
  assert.strictEqual(lines(), 0);
  await page.tick();
  assert.strictEqual(lines(), 1);
  await page.tick();
  assert.strictEqual(lines(), 2);
});

test('a new version of a model that was not moved is fitted again, and the old one is released', async () => {
  const page = await open();
  const live = page.gl.live.size;
  await page.load(glb([designBox([20, 20, 20])]));
  near(page.camera().scale, 13.5);
  assert.strictEqual(page.gl.live.size, live);
});

test('a new version of a model that was moved keeps the camera at the same place in the design', async () => {
  const page = await open();
  drag(page, MIDDLE, 54, 0);
  near(page.camera().origin, [54, 0]);
  // The new version is larger, and its middle is 3 units further to the right and 2 higher.
  await page.load(glb([designBox([13, 10, 12], [3, 0, 2])]));
  near(page.camera().scale, 27);
  near(page.camera().origin, [54 + 3 * 27, 2 * 27]);
});

test('a model that arrives while the camera glides keeps the view that the glide goes to', async () => {
  for (const moved of [false, true]) {
    const page = await open({ changes: { animate: true } });
    if (moved) {
      page.byId('around').send('click');
    } else {
      page.byId('home').send('click');
    }
    page.frame();
    await page.load(glb([designBox([10, 10, 10])]));
    near(page.camera().b, moved ? [0, 1, 0] : ScCamera.level(Math.PI / 4, Math.asin(THIRD)).b, `moved ${moved}`);
  }
});

test('an older load that ends late is ignored', async () => {
  const page = openPage();
  page.send({ model: 'old' });
  page.send({ model: 'new' });
  assert.deepStrictEqual(page.fetches.map((request) => request.address), ['old', 'new']);
  page.answer(glb([designBox([10, 10, 10])]), { index: 1 });
  await page.flush();
  page.settle();
  const scale = page.camera().scale;
  page.answer(glb([designBox([40, 40, 40])]));
  await page.flush();
  page.settle();
  near(page.camera().scale, scale);

  page.send({ model: 'old' });
  page.send({ model: 'new' });
  page.answer(glb([designBox([10, 10, 10])]), { index: 1 });
  await page.flush();
  page.fetches.shift().reject(new Error('too late'));
  await page.flush();
  assert(!page.posted.some((message) => message.failed));
  assert.strictEqual(page.byId('model').hidden, false);
});

test('a model that cannot be read tells the extension why, and takes the old model away', async () => {
  const cases = [
    [(page) => page.answer(CUBE, { ok: false }), 'The 3D model could not be read.'],
    [(page) => page.fetches.shift().reject(new Error('no network')), 'no network'],
    [(page) => page.answer(new ArrayBuffer(4)), 'The exported model is not a GLB file.'],
  ];
  for (const [answer, message] of cases) {
    const page = await open();
    page.send({ loading: true, model: 'next' });
    answer(page);
    await page.flush();
    assert.deepStrictEqual(page.posted, [{ failed: message }]);
    assert.deepStrictEqual(['model', 'around', 'loading'].map((id) => page.byId(id).hidden), [true, true, true]);
    assert.strictEqual(page.gl.live.size, 0);
  }
});

test('a computer that cannot draw 3D says so', async () => {
  for (const [state, message] of [
    [{ webgl: false }, 'This computer cannot draw 3D in VS Code.'],
    [{ links: false }, 'The 3D model could not be drawn: a fault in a shader'],
  ]) {
    const page = openPage();
    Object.assign(page, state);
    await page.load(CUBE);
    assert.deepStrictEqual(page.posted.at(-1), { failed: message });
  }
  // A context that is lost while the program is made is not an error, because it comes back.
  const page = openPage();
  Object.assign(page, { links: false, lost: true });
  await page.load(CUBE);
  assert.strictEqual(page.byId('model').hidden, false);
});

test('model null goes back to the picture, in the view that was chosen last', async () => {
  const page = await open();
  page.byId('picture').src = 'data:stored';
  drag(page, LEFT, 80, 30);
  page.send({ model: null });
  page.settle();
  assert.deepStrictEqual(['model', 'around', 'picture'].map((id) => page.byId(id).hidden), [true, true, false]);
  assert.strictEqual(page.gl.live.size, 0);
  // The next model is fitted in the front view, which was the last one chosen.
  await page.load(CUBE);
  sameDirections(page.camera(), FRONT);
  near(page.camera().origin, [0, 0]);
});

test('model null stops a model that is still loading, and one whose lines are still worked out', async () => {
  const page = openPage();
  page.send({ model: 'm' });
  page.send({ model: null });
  page.answer(CUBE);
  await page.flush();
  assert.strictEqual(page.byId('model').hidden, true);

  page.send({ model: 'm' });
  page.answer(CUBE);
  await page.promises();
  page.send({ model: null });
  await page.flush();
  assert.strictEqual(page.gl.live.size, 0, 'no lines are sent for a model that is gone');
});

test('without SolidCraft, the tab shows how to get it and hides the buttons for other views', () => {
  const page = openPage();
  const state = () => [page.byId('missing').hidden, page.byId('axes').hidden, page.byId('home').hidden,
    page.corner.classList.contains('alone')];
  page.send({ missing: true });
  assert.deepStrictEqual(state(), [false, true, true, true]);
  page.send({ missing: false });
  assert.deepStrictEqual(state(), [true, false, false, false]);
});

test('a note and the loading sign are shown and taken away', () => {
  const page = openPage();
  const [note, loading] = [page.byId('note'), page.byId('loading')];
  page.send({ note: 'SolidCraft could not export the 3D model', loading: true });
  assert.deepStrictEqual([note.textContent, note.hidden, loading.hidden], ['SolidCraft could not export the 3D model', false, false]);
  page.send({ picture: '' });
  assert.deepStrictEqual([note.hidden, loading.hidden], [false, false], 'a message without them leaves them');
  page.send({ note: '', loading: false });
  assert.deepStrictEqual([note.textContent, note.hidden, loading.hidden], ['', true, true]);
});

test('a lost WebGL context gets the model again when it is restored', async () => {
  const page = await open();
  const canvas = page.byId('model');
  assert(canvas.send('webglcontextlost').prevented, 'the context can only be restored when the loss is accepted');
  const before = page.camera();
  page.gl.live.clear();
  page.gl.frames.length = 0;
  canvas.send('webglcontextrestored');
  page.settle();
  const { draws } = page.gl.frames.at(-1);
  assert.deepStrictEqual(draws.map((draw) => draw.mode), ['TRIANGLES', 'LINES']);
  assert(draws.every((draw) => page.gl.live.has([...page.gl.arrays].find(([, value]) => value === draw.array)[0])));
  near(page.camera().scale, before.scale);

  const empty = openPage();
  empty.byId('model').send('webglcontextrestored');
  empty.settle();
  assert.strictEqual(empty.gl.frames.length, 0);

  // Lost before the lines were worked out.
  const early = openPage();
  early.send({ model: 'm' });
  early.answer(CUBE);
  await early.promises();
  early.byId('model').send('webglcontextrestored');
  early.settle();
  assert.deepStrictEqual(early.gl.frames.at(-1).draws.map((draw) => draw.mode), ['TRIANGLES']);
});

// --- Pictures -----------------------------------------------------------------------------------------------------

const styles = (picture) => ['width', 'height', 'left', 'top'].map((name) => parseFloat(picture.style[name]));

test('the drawn part of a picture gets the size and the place that the model gets', async () => {
  const page = openPage();
  page.send({ picture: 'data:a' });
  // Wider than 600 pixels, so it is read at a smaller size. The faint strip at the left does not count.
  await page.decoded('data:a', { width: 1000, height: 500, opaque: [[0, 0, 100, 500, 40], [200, 100, 600, 300, 41]] });
  const picture = page.byId('picture');
  // 400 by 200 pixels of the picture are drawn: 800 / 400 * 0.9 = 1.8.
  near(styles(picture), [1800, 900, 400 - 400 * 1.8, 300 - 200 * 1.8]);
  assert.strictEqual(picture.hidden, false);
  assert.strictEqual(picture.alt, 'Preview of part.sc');

  page.resize(400, 600);
  near(styles(picture), [900, 450, 200 - 400 * 0.9, 300 - 200 * 0.9]);
});

test('an empty picture is fitted as a whole, and one without a size is left as it is', async () => {
  const page = openPage();
  page.send({ picture: 'data:empty' });
  await page.decoded('data:empty', { width: 400, height: 300, opaque: [] });
  near(styles(page.byId('picture')), [720, 540, 40, 30]);

  page.send({ picture: 'data:none' });
  await page.decoded('data:none', { width: 0, height: 0, opaque: [] });
  assert.strictEqual(page.byId('picture').style.width, undefined);

  const hidden = openPage();
  hidden.resize(0, 0);
  hidden.send({ picture: 'data:a' });
  await hidden.decoded('data:a');
  assert.strictEqual(hidden.byId('picture').style.width, undefined, 'the tab is not on screen');
});

test('a picture that is ready late does not replace a newer one, and a damaged one replaces nothing', async () => {
  const page = openPage();
  page.send({ picture: 'data:old' });
  page.send({ picture: 'data:new' });
  await page.decoded('data:new');
  await page.decoded('data:old');
  assert.strictEqual(page.byId('picture').src, 'data:new');
  page.send({ picture: 'data:damaged' });
  await page.failDecode('data:damaged');
  assert.strictEqual(page.byId('picture').src, 'data:new');
});

test('a picture that arrives while the model is shown stays hidden', async () => {
  const page = await open();
  page.send({ picture: 'data:a' });
  await page.decoded('data:a');
  assert.strictEqual(page.byId('picture').hidden, true);
  page.send({ model: null });
  assert.strictEqual(page.byId('picture').hidden, false);
});

// --- The mouse ----------------------------------------------------------------------------------------------------

/** What a drag of 50 pixels to the right and up did to the camera. */
function effect(page, button, held) {
  // A click on the tip of the view that is shown would show the other side.
  if (page.camera().b[1] > -0.9999) {
    clickTip(page, WAYS['-y']);
    page.settle();
  }
  const before = page.camera();
  drag(page, button, 50, -50, held);
  const after = page.camera();
  const factor = zoomed(before, after);
  if (Math.abs(factor - 1) > 1e-6) {
    near(under(after, 0, 0), under(before, 0, 0), 'a drag zooms in on the middle');
    // The distance is 50 pixels up, or 50 to the right: each gives the same size.
    near(Math.abs(Math.log(factor)), 0.5);
    return factor > 1 ? 'zoom in' : 'zoom out';
  }
  if (Math.abs(after.b[1] - before.b[1]) > 1e-6) {
    // The model follows the mouse: its left side and its underside come into view.
    assert(after.b[0] < 0 && after.b[2] < 0, `turned the wrong way: ${after.b}`);
    return 'turn';
  }
  if (Math.abs(after.origin[0] - before.origin[0]) > 1e-6) {
    near(after.origin, [before.origin[0] + 50, before.origin[1] + 50], 'the model follows the mouse');
    return 'move';
  }
  return 'nothing';
}

const MOUSE = {
  fusion: [[LEFT, '', 'turn'], [MIDDLE, '', 'move'], [MIDDLE, 's', 'turn'], [MIDDLE, 'sc', 'zoom in'], [RIGHT, '', 'turn']],
  'right-drag-orbit': [[RIGHT, '', 'turn'], [RIGHT, 'c', 'move'], [RIGHT, 'm', 'move'], [MIDDLE, '', 'move']],
  // SolidWorks reverses the direction of zooming.
  solidworks: [[MIDDLE, '', 'turn'], [MIDDLE, 'c', 'move'], [MIDDLE, 's', 'zoom out'], [RIGHT, '', 'nothing']],
  creo: [[MIDDLE, 'c', 'zoom out'], [MIDDLE, 's', 'move'], [MIDDLE, '', 'turn']],
  alias: [[LEFT, 'sa', 'turn'], [MIDDLE, 'sa', 'move'], [RIGHT, 'sa', 'zoom in']],
  maya: [[LEFT, 'a', 'turn'], [MIDDLE, 'a', 'move'], [RIGHT, 'a', 'zoom in'], [RIGHT, '', 'nothing']],
  blender: [[MIDDLE, '', 'turn'], [MIDDLE, 's', 'move'], [MIDDLE, 'c', 'zoom in']],
  openscad: [[LEFT, '', 'turn'], [RIGHT, '', 'move'], [RIGHT, 's', 'zoom in']],
  hfss: [[LEFT, 'a', 'move'], [LEFT, 'sa', 'zoom in'], [MIDDLE, '', 'nothing']],
};

for (const [name, lines] of Object.entries(MOUSE)) {
  test(`the mouse with the mapping ${name}`, async () => {
    const page = await open({ chosen: { controls: name, orbit: 'free' } });
    for (const [button, held, expected] of lines) {
      assert.strictEqual(effect(page, button, held), expected, `button ${button} with "${held}"`);
    }
  });
}

test('a turn goes 0.008 radians for each pixel, to the side that the model is dragged to', async () => {
  for (const freeTurn of [true, false]) {
    const page = await open({ changes: { freeTurn } });
    drag(page, LEFT, 50, 0);
    near(page.camera().b, [-Math.sin(0.4), -Math.cos(0.4), 0], 'right shows the left side');
    drag(page, LEFT, -50, 0);
    drag(page, LEFT, 0, 50);
    near(page.camera().b, [0, -Math.cos(0.4), Math.sin(0.4)], 'down shows the top');
    near(page.camera().origin, [0, 0], 'the model turns around its middle');
  }
});

test('only a free orbit turns the model over the top', async () => {
  for (const [freeTurn, over] of [[true, true], [false, false]]) {
    const page = await open({ changes: { freeTurn } });
    drag(page, LEFT, 0, 300);
    assert.strictEqual(page.camera().u[2] < 0, over, `free ${freeTurn}`);
  }
});

test('zoom by dragging follows the direction that is set', async () => {
  for (const [reverseZoom, reverseDragZoom, expected] of [
    [false, false, 0.5], [true, false, -0.5], [false, true, -0.5], [true, true, 0.5],
  ]) {
    const page = await open({ changes: { reverseZoom, reverseDragZoom, drag: [{ button: RIGHT, keys: [], does: 'zoom' }] } });
    const before = page.camera();
    drag(page, RIGHT, 0, -50);
    near(Math.log(zoomed(before, page.camera())), expected);
  }
});

test('the drag to zoom of Maya goes to the side, and not up', async () => {
  const page = await open({ chosen: { controls: 'maya' } });
  const before = page.camera();
  drag(page, RIGHT, 0, -50, 'a');
  near(page.camera().scale, before.scale);
  drag(page, RIGHT, -50, 0, 'a');
  near(Math.log(zoomed(before, page.camera())), -0.5);
});

test('a drag ends when the button is let go or the pointer is taken away', async () => {
  for (const end of ['pointerup', 'pointercancel']) {
    const page = await open();
    const canvas = page.byId('model');
    canvas.send('pointerdown', { button: MIDDLE, pointerId: 7, ...at(0, 0) });
    assert.deepStrictEqual([canvas.captured, canvas.classList.contains('held')], [7, true]);
    canvas.send('pointermove', { ...at(0, 0) });
    canvas.send(end, { button: MIDDLE, ...at(0, 0) });
    canvas.send('pointermove', { ...at(90, 0) });
    page.settle();
    near(page.camera().origin, [0, 0], end);
    assert.strictEqual(canvas.classList.contains('held'), false);
  }
});

test('a button that does nothing is not held', async () => {
  const page = await open({ chosen: { controls: 'solidworks' } });
  const canvas = page.byId('model');
  canvas.send('pointerdown', { button: RIGHT, ...at(0, 0) });
  assert.strictEqual(canvas.captured, null);
  // The middle button is followed also without an action, but it is not shown as held.
  page.send({ controls: controls({ drag: [] }) });
  canvas.send('pointerdown', { button: MIDDLE, pointerId: 3, ...at(0, 0) });
  assert.deepStrictEqual([canvas.captured, canvas.classList.contains('held')], [3, false]);
  canvas.send('pointermove', { ...at(50, 0) });
  page.settle();
  near(page.camera().origin, [0, 0]);
});

test('the browser does not get the right click or the middle button', async () => {
  const canvas = openPage().byId('model');
  assert(canvas.send('contextmenu').prevented);
  assert(canvas.send('mousedown', { button: MIDDLE }).prevented);
  assert(!canvas.send('mousedown', { button: LEFT }).prevented);
});

test('Shift turns from one straight or diagonal view to the next', async () => {
  const page = await open();
  drag(page, RIGHT, 20, 0, 's', { steps: 4 });
  sameDirections(page.camera(), FRONT, 'a small drag stays');
  // 100 pixels are 46 degrees, in steps that are each too small to leave a view.
  drag(page, RIGHT, 100, 0, 's', { steps: 20 });
  near(page.camera().b, [-HALF, -HALF, 0]);
  drag(page, RIGHT, 100, 0, 's');
  near(page.camera().b, [-1, 0, 0]);
  // With Fusion, Shift and the middle button turn, and do not snap.
  drag(page, MIDDLE, 20, 0, 's');
  near(page.camera().b, [-Math.cos(0.16), Math.sin(0.16), 0]);
});

// --- The turning point --------------------------------------------------------------------------------------------

test('the model turns around its middle while the tab shows it', async () => {
  const page = await open();
  drag(page, MIDDLE, 200, 100);
  drag(page, LEFT, 100, 60);
  near(page.camera().origin, [200, -100]);
});

test('with its middle outside the tab, the model turns around the point in the middle of the tab', async () => {
  const page = await open();
  drag(page, MIDDLE, 540, 0);
  near(under(page.camera(), 0, 0), [-20, 0]);
  drag(page, LEFT, Math.PI / 2 / 0.008, 0);
  // The point 20 units to the left of the middle stays, and is now seen from the left side.
  near(page.camera().b, [-1, 0, 0]);
  near(page.camera().origin, [0, 0], 'the middle of the model is now behind that point');
  near(page.camera().r, [0, -1, 0]);
});

/**
 * A long bar, seen from the front with its middle to the left of the tab, after which a new version of it lies 100 units
 * further back. The point that the camera looks at is then 100 units in front of the model.
 */
async function barInFront(times) {
  const page = await open({ model: glb([designBox([100, 1, 1])]) });
  const scale = page.camera().scale;
  drag(page, MIDDLE, -70 * scale, 0);
  roll(page, -Math.log(times) / 0.0015);
  await page.load(glb([designBox([100, 1, 1], [0, 100, 0])]));
  return page;
}

test('a turning point far from the model is first brought to the depth of the model', async () => {
  // Zoomed out, the middle plane of the bar is close to what is on screen.
  const page = await barInFront(2);
  near(under(page.camera(), 0, 0), [70, 0]);
  drag(page, LEFT, Math.PI / 2 / 0.008, 0);
  near(page.camera().origin, [0, 0], 'the point in the middle of the bar stays, and the middle of the bar is behind it');
});

test('close to the surface, the turning point is on the surface in the middle of the tab', async () => {
  // Zoomed in until half the height of the tab is less than the depth of the bar, so the front of the bar is chosen.
  const page = await barInFront(400);
  const { scale } = page.camera();
  drag(page, LEFT, Math.PI / 2 / 0.008, 0);
  near(page.camera().origin, [-scale, 0], 'the front of the bar, 1 unit before its middle, stays', 1e-2);
});

test('without the model in the middle of the tab, the point that the camera looks at stays', async () => {
  const page = await barInFront(2);
  const { scale } = page.camera();
  drag(page, MIDDLE, -40 * scale, 0);
  drag(page, LEFT, Math.PI / 2 / 0.008, 0);
  // That point is 110 units to the right of the middle of the bar and 100 in front of it.
  near(page.camera().origin, [-100 * scale, 0], 'after a quarter turn its distance in depth is on screen', 1e-2);
});

test('the half-turn button turns the model around the upright axis of the tab', async () => {
  const page = await open();
  drag(page, MIDDLE, 100, 0);
  page.byId('around').send('click');
  page.settle();
  near(page.camera().b, [0, 1, 0]);
  near(page.camera().u, [0, 0, 1]);
  near(page.camera().origin, [100, 0]);
  // The turned model is not fitted any more, so a new version keeps the camera.
  await page.load(glb([designBox([20, 20, 20])]));
  near(page.camera().scale, 27);

  const tilted = await open({ view: null });
  const before = tilted.camera();
  tilted.byId('around').send('click');
  tilted.settle();
  near(tilted.camera().u, before.u);
  near(ScCamera.dot(tilted.camera().b, before.b), 2 * ScCamera.dot(before.b, before.u) ** 2 - 1);
});

test('a model that stands tilted is brought upright when the orbit becomes fixed', async () => {
  for (const animate of [false, true]) {
    const page = await open();
    drag(page, LEFT, 0, 100);
    drag(page, LEFT, 100, 0);
    const tilted = page.camera();
    assert(Math.abs(tilted.r[2]) > 0.1);
    page.send({ controls: controls({ animate, freeTurn: false }) });
    page.frame();
    assert.strictEqual(Math.abs(page.camera().r[2]) < 1e-9, !animate, 'with animation it takes a while');
    // The same controls again while it glides do not start over.
    page.send({ controls: controls({ animate, freeTurn: false }) });
    page.settle();
    near(page.camera().r[2], 0);
    assert(page.camera().u[2] > 0);
    near(page.camera().b, tilted.b, 'the side that is seen stays');
  }
});

test('other controls do not move the model', async () => {
  const page = await open();
  drag(page, LEFT, 40, 25);
  const before = page.camera();
  page.send({ controls: controls({ freeTurn: true, reverseZoom: true }) });
  page.settle();
  sameDirections(page.camera(), before);
  drag(page, LEFT, 0, 0);
  page.send({ controls: controls({ freeTurn: false }) });
  page.settle();
  assert(Math.abs(page.camera().r[2]) < 1e-9);
  // Without a model there is nothing to bring upright.
  const empty = openPage();
  empty.send({ controls: controls({ freeTurn: false }) });
  empty.settle();
  assert.strictEqual(empty.gl.frames.length, 0);
});

// --- The wheel and the trackpad -----------------------------------------------------------------------------------

test('the mouse wheel zooms in forward, by the speed and in the direction that are set', async () => {
  // A step of the wheel is in points, in lines of 40 points, or in pages of the height of the tab.
  for (const [changes, deltaY, deltaMode, expected] of [
    [{}, -100, 0, 0.15], [{}, 100, 0, -0.15], [{ wheelZoomSpeed: 2 }, -100, 0, 0.3], [{ reverseZoom: true }, -100, 0, -0.15],
    [{}, -3, 1, 3 * 40 * 0.0015], [{ wheelZoomSpeed: 0.25 }, -1, 2, 600 * 0.0015 * 0.25],
  ]) {
    const page = await open({ changes });
    const before = page.camera();
    roll(page, deltaY, { deltaMode });
    near(Math.log(zoomed(before, page.camera())), expected, JSON.stringify([changes, deltaY, deltaMode]));
  }
});

test('zoom keeps the point under the pointer, or the middle of the tab, in its place', async () => {
  for (const zoomToPointer of [true, false]) {
    const page = await open({ changes: { zoomToPointer } });
    drag(page, MIDDLE, 30, 40);
    const before = page.camera();
    roll(page, -200, { x: 150, y: 90 });
    const after = page.camera();
    const [x, y] = zoomToPointer ? [150, 90] : [0, 0];
    near(under(after, x, y), under(before, x, y), `pointer ${zoomToPointer}`);
    assert(after.scale > before.scale);
  }
});

test('smooth zoom does nine tenths in a tenth of a second', async () => {
  const page = await open({ changes: { smoothWheel: true } });
  const before = page.camera().scale;
  const event = { deltaX: 0, deltaY: -400, deltaMode: 0, wheelDeltaX: 0, wheelDeltaY: 120, ...at(0, 0) };
  const done = () => Math.log(page.camera().scale / before) / 0.6;
  page.byId('model').send('wheel', event);
  page.frame();
  near(done(), 1 - 0.1 ** (1 / 6), 'the first frame counts as a sixtieth of a second');
  page.frame(50);
  page.frame(100 / 3);
  near(done(), 0.9);
  page.settle();
  near(done(), 1);
  assert(!page.waiting());

  // A tab that was frozen does not jump more than a tenth of a second.
  page.byId('model').send('wheel', event);
  page.frame();
  const half = page.camera().scale;
  page.frame(5000);
  near(Math.log(page.camera().scale / half) / 0.6, 0.1 ** (1 / 6) * 0.9);
});

test('without smooth zoom the wheel zooms at once, and a drag stops a smooth zoom', async () => {
  const sharp = await open();
  const before = sharp.camera().scale;
  sharp.byId('model').send('wheel', { deltaX: 0, deltaY: -400, deltaMode: 0, wheelDeltaY: 120, wheelDeltaX: 0, ...at(0, 0) });
  sharp.frame();
  near(Math.log(sharp.camera().scale / before), 0.6);

  const page = await open({ changes: { smoothWheel: true } });
  page.byId('model').send('wheel', { deltaX: 0, deltaY: -400, deltaMode: 0, wheelDeltaY: 120, wheelDeltaX: 0, ...at(0, 0) });
  page.frame();
  const reached = page.camera().scale;
  drag(page, MIDDLE, 10, 0);
  near(page.camera().scale, reached);
});

test('a wheel that tilts to the side moves the model the other way than two fingers', async () => {
  for (const [changes, expected] of [[{}, 30], [{ reverseMoveX: true }, -30]]) {
    const page = await open({ changes });
    const before = page.camera();
    roll(page, 0, { deltaX: 30 });
    near(page.camera().origin, [expected, 0]);
    near(page.camera().scale, before.scale);
  }
});

test('zoom stops at ten thousand times the size of the model, both ways', async () => {
  const radius = Math.hypot(10, 10, 10);
  for (const [delta, half] of [[-1e5, radius * 1e-4], [1e5, radius * 1e4]]) {
    const page = await open();
    roll(page, delta);
    near(page.camera().scale / ((300 / half) * 0.9), 1);
  }
});

test('two fingers move the model along, in the directions that are set', async () => {
  for (const [changes, expected] of [
    [{}, [-10, 20]], [{ reverseMoveX: true }, [10, 20]], [{ reverseMoveY: true }, [-10, -20]],
  ]) {
    const page = await open({ changes });
    slide(page, 10, 20);
    near(page.camera().origin, expected, JSON.stringify(changes));
  }
});

test('two fingers turn the model when the mapping or Shift says so', async () => {
  for (const [chosen, held, changes, side] of [
    [{ controls: 'blender' }, '', {}, -1], [{ controls: 'blender' }, '', { reverseTwoFingerTurn: true }, 1],
    [{ controls: 'fusion' }, 's', {}, -1],
  ]) {
    const page = await open({ chosen, changes });
    slide(page, -50, 0, { held });
    near(page.camera().b, [side * Math.sin(0.4), -Math.cos(0.4), 0]);
  }
});

test('two fingers zoom when panning with the trackpad is off', async () => {
  const page = await open({ changes: { twoFingers: 'zoom' } });
  const before = page.camera();
  slide(page, 0, -100, { x: 90, y: 60 });
  near(Math.log(zoomed(before, page.camera())), 0.15);
  near(under(page.camera(), 90, 60), under(before, 90, 60));
});

test('what is left of a turn does not move the model after Shift is released', async () => {
  const page = await open();
  slide(page, -50, 0, { held: 's', time: 1000 });
  const turned = page.camera();
  slide(page, -50, 30, { time: 1050 });
  slide(page, -50, 30, { time: 1140 });
  sameDirections(page.camera(), turned);
  near(page.camera().origin, turned.origin);
  slide(page, -50, 0, { time: 1300 });
  near(page.camera().origin, [turned.origin[0] + 50, 0], 'a new movement moves again');
});

test('Shift that is pressed during a movement turns the rest of it', async () => {
  const page = await open();
  slide(page, -50, 0, { time: 1000 });
  slide(page, -50, 0, { held: 's', time: 1050 });
  near(page.camera().b, [-Math.sin(0.4), -Math.cos(0.4), 0]);
});

test('automatic scrolling tells a trackpad from a mouse wheel', async () => {
  const cases = [
    ['automatic', { deltaY: 100, wheelDeltaY: -300 }, 'move'],
    ['automatic', { deltaY: 100, wheelDeltaY: -120 }, 'zoom'],
    ['automatic', { deltaX: 40, deltaY: 100, wheelDeltaX: -40, wheelDeltaY: -300 }, 'both'],
    ['automatic', { deltaY: 3, wheelDeltaY: -9, deltaMode: 1 }, 'zoom'],
    ['wheel', { deltaY: 100, wheelDeltaY: -300 }, 'zoom'],
    ['trackpad', { deltaY: 100, wheelDeltaY: -120 }, 'move'],
  ];
  for (const [scrolling, event, expected] of cases) {
    const page = await open({ changes: { scrolling } });
    const before = page.camera();
    page.byId('model').send('wheel', { deltaX: 0, deltaMode: 0, wheelDeltaX: 0, ...at(0, 0), ...event });
    page.settle();
    const zoom = Math.abs(zoomed(before, page.camera()) - 1) > 1e-6;
    const found = zoom ? (page.camera().origin[0] ? 'both' : 'zoom') : 'move';
    assert.strictEqual(found, expected, `${scrolling} ${JSON.stringify(event)}`);
  }
});

test('a pinch zooms, and Cmd with a scroll zooms half as fast', async () => {
  for (const [changes, held, expected] of [[{}, 'c', 1], [{}, 'm', 0.5], [{ reverseZoom: true }, 'c', -1]]) {
    const page = await open({ changes });
    const before = page.camera();
    roll(page, -100, { held, x: 100, y: 50 });
    near(Math.log(zoomed(before, page.camera())), expected, held);
    near(under(page.camera(), 100, 50), under(before, 100, 50));
  }
});

/** How far a scroll of 100 with these keys zoomed: 0.15 as a mouse wheel does, 1 as a pinch does, or 0.5 with Cmd. */
function scrolled(page, held) {
  const before = page.camera();
  slide(page, 0, -100, { held, time: (page.time += 1000) });
  return +Math.log(zoomed(before, page.camera())).toFixed(3);
}

test('the key to zoom with a scroll: Alt, alone', async () => {
  const page = await open({ changes: { scrollZoomKey: 'alt' } });
  assert.strictEqual(scrolled(page, 'a'), 0.15);
  assert.strictEqual(scrolled(page, 'sa'), 0, 'with Shift as well, the scroll turns the model');
});

test('the key to zoom with a scroll: a Ctrl that is really held, and not a pinch', async () => {
  const page = await open({ changes: { scrollZoomKey: 'ctrl' } });
  assert.strictEqual(scrolled(page, 'c'), 1, 'a pinch');
  page.window.send('keydown', { ctrlKey: true });
  assert.strictEqual(scrolled(page, 'c'), 0.15);
  page.window.send('keyup', { ctrlKey: false });
  assert.strictEqual(scrolled(page, 'c'), 1);
  page.window.send('keydown', { ctrlKey: true });
  page.window.send('blur');
  assert.strictEqual(scrolled(page, 'c'), 1, 'a key that was let go in another window');
});

test('the key to zoom with a scroll: Cmd on a Mac, and Ctrl elsewhere', async () => {
  const mac = await open({ changes: { scrollZoomKey: 'cmd' } });
  assert.strictEqual(scrolled(mac, 'm'), 0.15);
  const windows = await open({ changes: { scrollZoomKey: 'cmd' }, platform: 'Win32' });
  assert.strictEqual(scrolled(windows, 'm'), 0.5);
  windows.window.send('keydown', { ctrlKey: true });
  assert.strictEqual(scrolled(windows, 'c'), 0.15);
});

test('what is left of a scroll does not move the model after the zoom key is released', async () => {
  const page = await open({ changes: { scrollZoomKey: 'alt' } });
  slide(page, 0, -100, { held: 'a', time: 1000 });
  const after = page.camera();
  slide(page, 20, 30, { time: 1060 });
  slide(page, 20, 30, { time: 1150 });
  near(page.camera().origin, after.origin);
  slide(page, 20, 0, { time: 1300 });
  near(page.camera().origin, [after.origin[0] - 20, after.origin[1]]);
});

// --- Views, buttons and animation ---------------------------------------------------------------------------------

test('the axis widget shows the side of the tip, and a second click the other side', async () => {
  const page = await open();
  clickTip(page, WAYS.x);
  page.settle();
  near(page.camera().b, [1, 0, 0]);
  clickTip(page, WAYS.x);
  page.settle();
  near(page.camera().b, [-1, 0, 0]);
  assert.deepStrictEqual(page.posted, [{ view: 'right', still: false }, { view: 'left', still: false }]);
});

test('every tip of the axis widget has its own view', async () => {
  const names = { x: 'right', '-x': 'left', y: 'back', '-y': 'front', z: 'top', '-z': 'bottom' };
  for (const [tip, name] of Object.entries(names)) {
    const page = await open({ view: null });
    clickTip(page, WAYS[tip]);
    page.settle();
    near(page.camera().b, WAYS[tip], tip);
    near(page.camera().origin, [0, 0]);
    assert.deepStrictEqual(page.posted, [{ view: name, still: false }]);
  }
});

test('from above and below, the square view closest to how the model lies is used', async () => {
  const page = await open();
  clickTip(page, WAYS.x);
  page.settle();
  clickTip(page, WAYS.z);
  page.settle();
  near(page.camera().b, [0, 0, 1]);
  near(page.camera().r, [0, 1, 0], 'as seen from the right');
  clickTip(page, WAYS.z);
  page.settle();
  near(page.camera().b, [0, 0, -1]);
  near(page.camera().r, [0, 1, 0]);
});

test('without a 3D model, a view asks for a picture of it', () => {
  const page = openPage();
  const lastTip = () => page.byId('axes').children.at(-1).children.at(-1).children.find((shape) => shape.tag === 'circle');
  const camera = ScCamera.level(Math.PI / 4, Math.asin(THIRD));
  clickTip(page, WAYS.z, camera);
  near([+lastTip().attributes.cx, +lastTip().attributes.cy], [0, 0], 'the widget shows the top view');
  page.byId('home').send('click');
  assert.deepStrictEqual(page.posted.slice(1), [{ view: 'top', still: true }, { view: 'iso', still: true }]);
  // A drag of the widget turns only a model.
  const axes = page.byId('axes');
  const before = +lastTip().attributes.cx;
  axes.send('pointerdown', { clientX: 752, clientY: 60 });
  axes.send('pointermove', { clientX: 800, clientY: 60 });
  axes.send('pointerup', { clientX: 800, clientY: 60 });
  page.settle();
  assert.strictEqual(+lastTip().attributes.cx, before);
});

test('a drag of the axis widget turns the model, and Shift snaps it', async () => {
  const page = await open();
  drag(page, MIDDLE, 100, 0);
  const axes = page.byId('axes');
  const send = (type, x, shiftKey = false) => axes.send(type, { clientX: 752 + x, clientY: 60, shiftKey });
  send('pointerdown', 0);
  send('pointermove', 50);
  send('pointerup', 50);
  page.settle();
  near(page.camera().b, [-Math.sin(0.4), -Math.cos(0.4), 0]);
  near(page.camera().origin, [100, 0]);
  send('pointerdown', 0);
  send('pointermove', 30, true);
  send('pointerup', 30);
  page.settle();
  near(page.camera().b, [-HALF, -HALF, 0]);
});

test('the house button shows the Iso view and fits the model again', async () => {
  const page = await open();
  drag(page, MIDDLE, 300, 100);
  roll(page, -500);
  page.byId('home').send('click');
  page.settle();
  near(page.camera().b, ScCamera.level(Math.PI / 4, Math.asin(THIRD)).b);
  near(page.camera().origin, [0, 0]);
  near(page.camera().scale, (300 / (10 * Math.sqrt(8 / 3))) * 0.9);
  assert.deepStrictEqual(page.posted, [{ view: 'iso', still: false }]);
});

test('the buttons of the tab tell the extension what to do', () => {
  const page = openPage();
  page.posted.length = 0;
  page.byId('again').send('click');
  page.byId('open').send('click');
  assert(page.byId('path').send('click').prevented);
  assert.deepStrictEqual(page.posted, [{ again: true }, { open: true }, { settings: true }]);
});

/** A click with the middle button at a time and a place. */
function middleClick(page, time, x = 0, end = 'pointerup') {
  const canvas = page.byId('model');
  canvas.send('pointerdown', { button: MIDDLE, timeStamp: time, ...at(x, 0) });
  canvas.send(end, { button: MIDDLE, timeStamp: time, ...at(x, 0) });
  page.settle();
}

/** A page that was turned and moved, to see what a double-click does. */
async function moved(middleDoubleClick) {
  const page = await open({ changes: { middleDoubleClick } });
  drag(page, LEFT, 50, 0);
  drag(page, MIDDLE, 200, 0);
  return page;
}

test('a double-click with the middle button shows the Iso view, fits the model or does nothing', async () => {
  for (const [does, views, origin] of [['home', [{ view: 'iso', still: false }], [0, 0]], ['fit', [], [0, 0]], ['off', [], [200, 0]]]) {
    const page = await moved(does);
    const before = page.camera();
    middleClick(page, 1000);
    middleClick(page, 1200, 3);
    assert.deepStrictEqual(page.posted, views, does);
    near(page.camera().origin, origin, does, 1e-3);
    if (does !== 'home') {
      sameDirections(page.camera(), before, 'the side that is seen stays');
    }
  }
});

test('two clicks that are slow, far apart, dragged or taken away are no double-click', async () => {
  const attempts = {
    slow: (page) => (middleClick(page, 1000), middleClick(page, 1300)),
    'far apart': (page) => (middleClick(page, 1000), middleClick(page, 1100, 6)),
    'taken away': (page) => (middleClick(page, 1000), middleClick(page, 1100, 0, 'pointercancel')),
    // Presses that move away and back are drags, although they end where they started.
    'a drag': (page) => [1000, 1100].forEach((timeStamp) => {
      const canvas = page.byId('model');
      canvas.send('pointerdown', { button: MIDDLE, timeStamp, ...at(0, 0) });
      canvas.send('pointermove', { button: MIDDLE, timeStamp, ...at(3, 0) });
      canvas.send('pointermove', { button: MIDDLE, timeStamp, ...at(0, 0) });
      canvas.send('pointerup', { button: MIDDLE, timeStamp, ...at(0, 0) });
    }),
    'another button': (page) => (drag(page, LEFT, 0, 0), drag(page, LEFT, 0, 0)),
  };
  for (const [name, attempt] of Object.entries(attempts)) {
    const page = await moved('home');
    attempt(page);
    assert.deepStrictEqual(page.posted, [], name);
  }
});

test('a third click does not count as a second double-click', async () => {
  const page = await moved('home');
  [1000, 1100, 1200].forEach((time) => middleClick(page, time));
  assert.strictEqual(page.posted.length, 1);
});

test('an animated change of view takes a quarter of a second, or half at the speed of SolidCraft', async () => {
  for (const [animateSpeed, milliseconds] of [[2, 250], [1, 500], [4, 125]]) {
    const page = await open({ changes: { animate: true, animateSpeed } });
    page.byId('home').send('click');
    page.frame();
    near(page.camera().b, [0, -1, 0], 'the first frame is the start');
    page.frame(milliseconds / 2);
    const half = page.camera().b;
    assert(half[0] > 0.2 && half[0] < 0.5, `${half}`);
    page.frame(milliseconds / 2 - 1);
    assert(page.waiting(), 'not there yet');
    page.frame(2);
    near(page.camera().b, [THIRD, -THIRD, THIRD]);
    assert(!page.waiting());
  }
});

test('without animation the view changes in one frame', async () => {
  const page = await open();
  page.byId('home').send('click');
  page.frame();
  near(page.camera().b, [THIRD, -THIRD, THIRD]);
  assert(!page.waiting());
});

test('a drag takes over from where an animation is', async () => {
  const page = await open({ changes: { animate: true } });
  page.byId('home').send('click');
  page.frame();
  page.frame(125);
  const half = page.camera();
  drag(page, LEFT, 1, 0);
  near(page.camera().b, ScCamera.dragged(half, 1, 0, true).b);
});

test('a move during an animation goes on from the end of it', async () => {
  const page = await open({ changes: { animate: true } });
  page.byId('home').send('click');
  page.frame();
  drag(page, MIDDLE, 20, 0);
  near(page.camera().b, [THIRD, -THIRD, THIRD]);
  near(page.camera().origin, [20, 0]);
});

test('a click on a tip or on the half-turn button during an animation counts from the end of it', async () => {
  const page = await open({ changes: { animate: true } });
  clickTip(page, WAYS.x);
  page.frame();
  // The camera is still almost at the front, but it is going to the right side, so this shows the left side.
  clickTip(page, WAYS.x, ScCamera.level(0, 0));
  page.settle();
  near(page.camera().b, [-1, 0, 0]);
  clickTip(page, WAYS['-y']);
  page.frame();
  page.byId('around').send('click');
  page.settle();
  near(page.camera().b, [0, 1, 0]);
});

test('a double-click to fit during an animation fits the view that the animation goes to', async () => {
  const page = await open({ changes: { animate: true, middleDoubleClick: 'fit' } });
  middleClick(page, 1000);
  page.byId('home').send('click');
  page.frame();
  middleClick(page, 1100);
  near(page.camera().b, [THIRD, -THIRD, THIRD]);
});

test('a model that goes away stops the animation and the zoom', async () => {
  const page = await open({ changes: { animate: true, smoothWheel: true } });
  page.byId('home').send('click');
  page.byId('model').send('wheel', { deltaX: 0, deltaY: -400, deltaMode: 0, wheelDeltaY: 120, wheelDeltaX: 0, ...at(0, 0) });
  page.frame();
  page.send({ model: null });
  page.settle();
  await page.load(CUBE);
  near(page.camera().b, [THIRD, -THIRD, THIRD]);
  near(page.camera().scale, (300 / (10 * Math.sqrt(8 / 3))) * 0.9);
});

test('the canvas follows a change of only the height or only the width of the tab', async () => {
  const page = await open();
  const canvas = page.byId('model');
  for (const [width, height] of [[800, 400], [500, 400]]) {
    page.resize(width, height);
    page.settle();
    assert.deepStrictEqual([canvas.width, canvas.height], [width, height]);
  }
});

test('a tab that is not on screen is not drawn', async () => {
  const page = await open();
  const frames = page.gl.frames.length;
  page.resize(0, 0);
  page.settle();
  assert.strictEqual(page.gl.frames.length, frames);
  page.resize(400, 300);
  page.settle();
  near(page.camera().scale, 13.5);
});
