// Runs axes.js with camera.js in the stand-in for the page, and keeps what the widget tells the viewer.
const assert = require('assert');
const test = require('node:test');
const ScCamera = require('../camera.js');
const { openPage } = require('./support/page.js');

const ISO = ScCamera.level(Math.PI / 4, Math.asin(1 / Math.sqrt(3)));
const FRONT = ScCamera.level(0, 0);
const WAYS = { X: [1, 0, 0], '-X': [-1, 0, 0], Y: [0, 1, 0], '-Y': [0, -1, 0], Z: [0, 0, 1], '-Z': [0, 0, -1] };

/** The widget, drawn as `camera` sees the axes. Its box is 104 pixels wide, with the middle at (752, 60). */
function widget(camera = ISO) {
  const page = openPage({ scripts: ['camera.js', 'axes.js'] });
  const svg = page.byId('axes');
  const told = [];
  const make = page.evaluate('ScAxes.make');
  const axes = make(svg, {
    tip: (way) => told.push(['tip', [...way]]),
    dragStart: () => told.push(['start']),
    drag: (dx, dy, event) => told.push(['drag', dx, dy, event.shiftKey]),
    dragEnd: () => told.push(['end']),
  });
  axes.draw(camera);
  const send = (type, x, y, more) => svg.send(type, { clientX: 752 + x, clientY: 60 + y, ...more });
  const click = (x, y) => (send('pointerdown', x, y), send('pointerup', x, y));
  const [, title, back, , front] = svg.children;
  /** The names of the tips, from the one furthest back to the one in front. */
  const order = () => [...back.children, ...front.children].map(name);
  return { page, svg, told, axes, send, click, title, back, front, order };
}

const shape = (group, tag) => group.children.find((one) => one.tag === tag);
/** The name of the tip in a group: its place in the widget says which axis it is. */
function name(group) {
  const letter = shape(group, 'text');
  const colour = shape(group, 'line').attributes.stroke;
  const axis = ['#cb4841', '#5da846', '#4361dd'].indexOf(colour);
  return `${letter ? '' : '-'}${'XYZ'[axis]}`;
}

/** The place of a tip on screen, from the middle of the widget, with y downwards. */
const place = (camera, way) => [ScCamera.dot(camera.r, way) * 32, -ScCamera.dot(camera.u, way) * 32];

test('a click on each of the six tips gives its direction', () => {
  for (const [tip, way] of Object.entries(WAYS)) {
    const made = widget();
    made.click(...place(ISO, way));
    assert.deepStrictEqual(made.told, [['tip', way]], tip);
    assert.strictEqual(made.svg.captured, 1);
  }
});

test('a tip is hit up to 11 pixels from its middle, and a click beside the tips does nothing', () => {
  const made = widget();
  const [x, y] = place(ISO, WAYS.Z);
  made.click(x, y - 10.9);
  made.click(x, y - 11.1);
  made.click(0, 50);
  assert.deepStrictEqual(made.told, [['tip', WAYS.Z]]);
});

test('of two tips at the same place, the one in front is clicked', () => {
  for (const [camera, expected] of [[FRONT, WAYS['-Y']], [ScCamera.level(Math.PI, 0), WAYS.Y]]) {
    const made = widget(camera);
    made.click(0, 0);
    assert.deepStrictEqual(made.told, [['tip', expected]]);
  }
});

test('the tips are drawn from back to front, also after a turn', () => {
  const made = widget(FRONT);
  const order = made.order();
  assert.deepStrictEqual([order[0], order[5]], ['Y', '-Y']);
  // Three tips are behind the middle of the widget and three in front of it.
  assert.deepStrictEqual([made.back.children.length, made.front.children.length], [3, 3]);

  made.axes.draw(ISO);
  assert.deepStrictEqual(made.order().slice(0, 3).sort(), ['-X', '-Z', 'Y']);
  assert.deepStrictEqual(made.order().slice(3).sort(), ['-Y', 'X', 'Z']);

  made.axes.draw(ScCamera.level(0, Math.PI / 2));
  assert.deepStrictEqual([made.order()[0], made.order()[5]], ['-Z', 'Z']);
  made.click(0, 0);
  assert.deepStrictEqual(made.told, [['tip', WAYS.Z]]);
});

test('the lines, the rings and the letters are at the places of the tips', () => {
  const made = widget(ISO);
  const groups = Object.fromEntries([...made.back.children, ...made.front.children].map((group) => [name(group), group]));
  for (const [tip, way] of Object.entries(WAYS)) {
    const [x, y] = place(ISO, way);
    const [ball, line, letter] = ['circle', 'line', 'text'].map((tag) => shape(groups[tip], tag));
    const at = (element, a, b) => [+element.attributes[a], +element.attributes[b]];
    const near = (value, expected) => expected.forEach((n, i) => assert(Math.abs(value[i] - n) < 1e-9, `${tip} ${value}`));
    near(at(ball, 'cx', 'cy'), [x, y]);
    if (letter) {
      near(at(letter, 'x', 'y'), [x, y]);
      assert.strictEqual(letter.textContent, tip);
      near(at(line, 'x2', 'y2'), [x, y]);
    } else {
      // The line of an open ring stops 6.8 pixels before the middle of the ring.
      const far = Math.hypot(x, y);
      near(at(line, 'x2', 'y2'), [x * (1 - 6.8 / far), y * (1 - 6.8 / far)]);
    }
    assert.strictEqual(ball.style.opacity, letter ? 1 : 0.6, tip);
    // With the Iso view, the positive axes that point to the viewer are X and Z.
    assert.strictEqual(line.style.opacity, tip === 'X' || tip === 'Z' ? 1 : 0.6, tip);
  }
});

test('the line of a ring that is seen from the front has no length', () => {
  const made = widget(FRONT);
  const ring = [...made.back.children, ...made.front.children].find((group) => name(group) === '-Y');
  assert.deepStrictEqual(['x2', 'y2'].map((a) => Math.abs(+shape(ring, 'line').attributes[a])), [0, 0]);
});

test('the pointer and the hint say what a press does at this place', () => {
  const made = widget();
  made.send('pointermove', ...place(ISO, WAYS.X));
  assert.deepStrictEqual([made.svg.style.cursor, made.title.textContent], ['pointer', 'Look along X']);
  made.send('pointermove', ...place(ISO, WAYS['-Z']));
  assert.deepStrictEqual([made.svg.style.cursor, made.title.textContent], ['pointer', 'Look along -Z']);
  made.send('pointermove', 0, 48);
  assert.deepStrictEqual([made.svg.style.cursor, made.title.textContent], ['grab', 'Drag to turn the model']);
  assert.deepStrictEqual(made.told, []);
});

test('a press that moves at most 4 pixels is a click on the tip where it started', () => {
  const made = widget();
  const [x, y] = place(ISO, WAYS.Z);
  made.send('pointerdown', x, y);
  made.send('pointermove', x + 4, y);
  made.send('pointerup', x + 4, y);
  assert.deepStrictEqual(made.told, [['tip', WAYS.Z]]);
});

test('a press that moves further is a drag, which gives each step and no click', () => {
  const made = widget();
  const [x, y] = place(ISO, WAYS.Z);
  made.send('pointerdown', x, y);
  made.send('pointermove', x + 3, y);
  made.send('pointermove', x + 6, y + 2, { shiftKey: true });
  assert.strictEqual(made.svg.style.cursor, 'grabbing');
  // Back at the start, it is still a drag.
  made.send('pointermove', x, y);
  made.send('pointerup', x, y);
  assert.deepStrictEqual(made.told, [['start'], ['drag', 6, 2, true], ['drag', -6, -2, false], ['end']]);
  assert.strictEqual(made.svg.style.cursor, '');
  made.send('pointermove', x, y);
  assert.strictEqual(made.told.length, 4, 'nothing is dragged after the button is let go');
});

test('only the left button presses, and a press that is taken away is no click', () => {
  const made = widget();
  const [x, y] = place(ISO, WAYS.Z);
  made.send('pointerdown', x, y, { button: 2 });
  made.send('pointerup', x, y, { button: 2 });
  made.send('pointerdown', x, y);
  made.send('pointercancel', x, y);
  made.send('pointerup', x, y);
  assert.deepStrictEqual(made.told, []);
  made.send('pointerdown', x, y);
  made.send('pointermove', x + 10, y);
  made.send('pointercancel', x + 10, y);
  assert.deepStrictEqual(made.told.map(([what]) => what), ['start', 'drag', 'end']);
  assert(made.svg.send('contextmenu').prevented);
});
