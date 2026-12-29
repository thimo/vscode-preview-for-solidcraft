// Runs the preview tab with a stand-in for the server of 3Dconnexion, which sends the messages that the real one sent.
const assert = require('assert');
const test = require('node:test');
const { openPage } = require('./support/page.js');
const { glb, designBox } = require('./support/glb-file.js');

// A cube of 20 units. In the tab of 800 by 600 pixels, its front view has 27 pixels per unit.
const CUBE = glb([designBox([10, 10, 10])]);
const TOPIC = '3dconnexion:3dcontroller/7';
const MISSING = 'wss://127.51.68.120/3dconnexion#5';

function near(value, expected, message = '') {
  assert.strictEqual(value.length, expected.length, message);
  expected.forEach((n, i) => assert(Math.abs(value[i] - n) < 1e-6, `${message} [${value}] is not [${expected}]`));
}

/** The server at the other end of `socket`. */
function serverOf(page, socket) {
  let asked = 0;
  const tell = async (...message) => {
    socket.onmessage({ data: JSON.stringify(message) });
    await page.promises();
  };
  /** Answers the last call of the page. */
  const answer = (value) => tell(3, socket.sent.at(-1)[1], value);
  const call = async (what, ...rest) => {
    const id = `server${++asked}`;
    await tell(8, TOPIC, [2, id, what, '', ...rest]);
    return socket.sent.find((message) => message[1] === id);
  };
  return {
    tell, answer,
    /** The answer of the page to a question for the property `name`: its value, or null when it has none. */
    read: async (name) => {
      const [kind, , value] = await call('self:read', name);
      assert(kind === 3 || (kind === 4 && value === MISSING), `${name}: ${kind} ${value}`);
      return kind === 3 ? value : null;
    },
    write: async (name, value) => assert.deepStrictEqual((await call('self:update', name, value)).slice(2), [null], name),
    /** Whether the page wants the movements, by the last thing that it said about it. */
    focus: () => socket.sent.filter((message) => message[2] === '3dx_rpc:update').at(-1)[4].focus,
  };
}

/** Answers the question for the port, and starts the session. */
async function join(page) {
  const [{ address }] = page.fetches;
  assert.strictEqual(address, 'https://127.51.68.120:8181/3dconnexion/nlproxy');
  page.fetches.shift().resolve({ json: async () => ({ port: 8182, version: '1.5.0' }) });
  await page.promises();
  const socket = page.sockets.at(-1);
  assert.deepStrictEqual([socket.address, socket.protocol], ['wss://127.51.68.120:8182', 'wamp']);
  const server = serverOf(page, socket);
  await server.tell(0, 'session', 1, 'Nl-Proxy');
  assert.deepStrictEqual(socket.sent.at(-1).slice(2, 4), ['3dx_rpc:create', '3dconnexion:3dmouse']);
  await server.answer({ connexion: 'abc' });
  assert.deepStrictEqual(socket.sent.at(-1).slice(2, 5), ['3dx_rpc:create', '3dconnexion:3dcontroller', 'abc']);
  await server.answer({ instance: 7 });
  assert(socket.sent.some(([kind, topic]) => kind === 5 && topic === TOPIC));
  return server;
}

/** A page in which the user works, with a cube seen from the front. */
async function open(changes) {
  const page = openPage();
  await page.load(CUBE);
  page.send({ controls: { ...page.evaluate('ScControls.resolve()'), animate: false, ...changes }, active: true });
  const server = await join(page);
  const front = await server.read('views.front');
  await server.write('view.affine', front.map((n, i) => (i === 7 ? -50 : n)));
  const [, , , x] = await server.read('view.extents');
  const wide = (x * page.camera().scale) / 27;
  await server.write('view.extents', [-wide, -wide, -100, wide, wide, 100]);
  page.settle();
  near([page.camera().scale], [27]);
  return { page, server };
}

test('the tab connects when it shows a model and the user works in it', async () => {
  const page = openPage();
  page.send({ active: true });
  assert.strictEqual(page.fetches.length, 0, 'not without a model');
  page.send({ active: false });
  await page.load(CUBE);
  assert.strictEqual(page.fetches.length, 0, 'not in the background');
  page.send({ active: true });
  const server = await join(page);
  assert.strictEqual(server.focus(), true);
  page.send({ active: false });
  assert.strictEqual(server.focus(), false);
  page.send({ active: true });
  assert.strictEqual(server.focus(), true);
  assert.strictEqual(page.sockets.length, 1);
  page.send({ model: null });
  assert.strictEqual(server.focus(), false, 'a picture cannot be moved');
});

test('a tab that is left while it connects does not take the 3D mouse', async () => {
  const page = openPage();
  page.send({ active: true });
  await page.load(CUBE);
  page.send({ active: false });
  assert.strictEqual((await join(page)).focus(), false);
});

test('the server gets the camera, the visible area and the size of the model', async () => {
  const { page, server } = await open();
  const far = Math.hypot(10, 10, 10) * 3;
  near(await server.read('view.affine'), [1, 0, 0, 0, 0, 0, -1, -far, 0, 1, 0, 0, 0, 0, 0, 1]);
  near(await server.read('view.extents'), [-400 / 27, -300 / 27, -2 * far, 400 / 27, 300 / 27, 2 * far]);
  near(await server.read('model.extents'), [-10, -10, -10, 10, 10, 10]);
  assert.strictEqual(await server.read('view.perspective'), false);
  for (const name of ['view.target', 'view.frustum', 'hit.lookat', 'something.new']) {
    assert.strictEqual(await server.read(name), null, name);
  }
  assert.strictEqual(page.posted.some((message) => message.failed), false);
});

test('the 3D mouse turns, moves and zooms the model', async () => {
  const { page, server } = await open();
  await server.write('motion', true);
  // From the right, with the middle of the tab 2 units above the middle of the model, and twice as large.
  await server.write('view.affine', [0, 0, 1, 50, 1, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 1]);
  await server.write('view.extents', [-200 / 27, -150 / 27, -100, 200 / 27, 150 / 27, 100]);
  await server.write('something.new', 1);
  page.settle();
  const { r, u, b, scale, origin } = page.camera();
  near([...r, ...u, ...b], [0, 1, 0, 0, 0, 1, 1, 0, 0]);
  near([scale], [54]);
  near(origin, [0, -108]);
  await server.write('motion', false);
  // The next movement starts where this one ended.
  const from = await server.read('view.affine');
  near([from[3], from[7], from[11]], [Math.hypot(10, 10, 10) * 3, 0, 2]);
  // A new version of the design keeps this camera.
  await page.load(CUBE);
  near([page.camera().scale], [54]);
});

test('the server finds the surface of the model in front of a place', async () => {
  const { server } = await open();
  await server.write('hit.lookfrom', [3, -50, 4]);
  near(await server.read('hit.lookat'), [3, -10, 4]);
  await server.write('hit.lookfrom', [30, -50, 4]);
  assert.strictEqual(await server.read('hit.lookat'), null);
});

test('without the software of 3Dconnexion the tab tries once each time that it becomes active', async () => {
  const page = openPage();
  await page.load(CUBE);
  for (let time = 0; time < 2; time++) {
    page.send({ active: true });
    assert.strictEqual(page.fetches.length, 1);
    page.fetches.shift().reject(new Error('no server'));
    await page.flush();
    assert.deepStrictEqual([page.fetches.length, page.sockets.length], [0, 0]);
    page.send({ active: false });
  }
});

test('a lost connection is made again while the tab is active', async () => {
  const { page } = await open();
  page.sockets[0].onclose();
  assert.strictEqual(page.fetches.length, 0, 'not at once');
  await page.tick();
  assert.strictEqual((await join(page)).focus(), true);
  page.send({ active: false });
  page.sockets[1].onclose();
  await page.tick();
  assert.strictEqual(page.fetches.length, 0, 'not in the background');
});

test('a server that refuses the session is left alone', async () => {
  const page = openPage();
  await page.load(CUBE);
  page.send({ active: true });
  page.fetches.shift().resolve({ json: async () => ({ port: 8182 }) });
  await page.promises();
  const [socket] = page.sockets;
  const server = serverOf(page, socket);
  await server.tell(0, 'session', 1, 'Nl-Proxy');
  await server.tell(4, socket.sent.at(-1)[1], MISSING, 'Connexion does not exist');
  assert(socket.closed);
  await page.flush();
  assert.strictEqual(page.fetches.length, 0);
});

test('the connection is tried again for as long as the server restarts, with more time in between', async () => {
  const { page } = await open();
  page.sockets[0].onclose();
  for (const delay of [2000, 4000, 8000]) {
    assert.deepStrictEqual(page.delays(), [delay]);
    await page.tick();
    page.fetches.shift().reject(new Error('no server'));
    await page.flush();
  }
  await page.tick();
  assert.strictEqual((await join(page)).focus(), true);
  assert.deepStrictEqual(page.delays(), []);
  page.sockets[1].onclose();
  page.send({ active: false });
  assert.deepStrictEqual(page.delays(), [], 'a tab in the background does not try');
});

test('a server that does not answer is given up, and is asked again for a tab that became active again', async () => {
  const page = openPage();
  await page.load(CUBE);
  page.send({ active: true });
  const late = page.fetches.shift();
  page.send({ active: false });
  page.send({ active: true });
  await page.tick();
  late.resolve({ json: async () => ({ port: 8182 }) });
  await page.flush();
  assert.strictEqual(page.sockets.length, 0, 'the late answer is not used');
  await page.tick();
  assert.strictEqual((await join(page)).focus(), true);
});

test('with a fixed vertical axis, the 3D mouse does not tilt the model to the side', async () => {
  const { page, server } = await open({ freeTurn: false });
  const m = await server.read('view.affine');
  const before = page.camera();
  const [c, s] = [Math.cos(0.3), Math.sin(0.3)];
  // The columns of the matrix are the directions to the right, up and to the viewer. This rolls the first two.
  const rolled = [0, 1, 2].flatMap((k) => {
    const [r, u, b, from] = m.slice(k * 4, k * 4 + 4);
    return [r * c + u * s, u * c - r * s, b, from];
  });
  await server.write('view.affine', [...rolled, 0, 0, 0, 1]);
  page.settle();
  const { r, u, b, origin } = page.camera();
  assert(Math.abs(r[2]) < 1e-6 && u[2] > 0, 'upright');
  near([b[2]], [before.b[2]], 'height');
  near(origin, before.origin, 'place');
  // A view button of the 3D mouse sends a level camera, which is shown as it is.
  await server.write('view.affine', [0, 0, 1, 50, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
  page.settle();
  const right = page.camera();
  near([...right.r, ...right.u, ...right.b], [0, 1, 0, 0, 0, 1, 1, 0, 0]);
});

test('a save keeps the camera when the server moved it without a movement of the 3D mouse', async () => {
  const { page, server } = await open();
  page.byId('home').send('click');
  page.settle();
  await server.write('view.affine', [1, 0, 0, 5, 0, 0, -1, -50, 0, 1, 0, 0, 0, 0, 0, 1]);
  page.settle();
  const before = page.camera();
  await page.load(CUBE);
  assert.deepStrictEqual(page.camera(), before);
});

test('a zoom that arrives while the tab has no size does nothing', async () => {
  const { page, server } = await open();
  const before = page.camera();
  page.resize(0, 0);
  assert.strictEqual(await server.read('view.extents'), null);
  await server.write('view.extents', [-1, -1, -100, 1, 1, 100]);
  page.resize(800, 600);
  await server.write('view.extents', [0, 0, 0, 0, 0, 0]);
  page.settle();
  assert.deepStrictEqual(page.camera(), before);
});

/** The controls with these settings of the 3D mouse in SolidCraft. */
const withCap = (page, prefs) => page.evaluate(`({ ...ScControls.resolve({ ...ScControls.readPrefs(''), ...${JSON.stringify(prefs)} }), animate: false })`);

test('the speed and the directions of SolidCraft apply to the movements of the cap', async () => {
  const { page, server } = await open();
  page.send({ controls: withCap(page, { space_mouse_speed: 2, space_mouse_reverse: [true, false, false, false, false, false] }) });
  await server.read('view.affine');
  const [, , , x, y] = await server.read('view.extents');
  await server.write('motion', true);
  // The software moves the model 1 unit to the left, and makes it 1.5 times as large.
  await server.write('view.affine', [1, 0, 0, 1, 0, 0, -1, -50, 0, 1, 0, 0, 0, 0, 0, 1]);
  page.settle();
  near(page.camera().origin, [54, 0], 'twice as far, to the right');
  await server.write('view.extents', [-x / 1.5, -y / 1.5, -100, x / 1.5, y / 1.5, 100]);
  page.settle();
  near([page.camera().scale], [27 * 1.5 ** 2], 'zoom');
  await server.write('motion', false);
  // Without a movement of the cap, the camera is that of the software.
  await server.write('view.affine', [1, 0, 0, 1, 0, 0, -1, -50, 0, 1, 0, 0, 0, 0, 0, 1]);
  await server.write('view.extents', [-x, -y, -100, x, y, 100]);
  page.settle();
  near([page.camera().scale, ...page.camera().origin], [27, -27, 0], 'as sent');
});

test('two axes that are exchanged in SolidCraft are exchanged in the preview', async () => {
  const { page, server } = await open();
  page.send({ controls: withCap(page, { space_mouse_axis_source: [1, 0, 2, 3, 4, 5] }) });
  await server.read('view.affine');
  const [, , , x, y] = await server.read('view.extents');
  await server.write('motion', true);
  await server.write('view.extents', [-x / 1.5, -y / 1.5, -100, x / 1.5, y / 1.5, 100]);
  page.settle();
  const { scale, origin } = page.camera();
  near([scale], [27], 'no zoom');
  // The zoom takes as long as a push to the side over this part of the height of the tab.
  near(origin, [(Math.log(1.5) / 1.5) * 0.6 * 600, 0], 'to the right');
});

test('the tab leaves the 3D mouse alone when it is off in SolidCraft', async () => {
  const { page, server } = await open();
  page.send({ controls: withCap(page, { space_mouse_enabled: false }) });
  assert.strictEqual(server.focus(), false);
  page.send({ controls: withCap(page, {}) });
  assert.strictEqual(server.focus(), true);
});

test('with a fixed vertical axis, a tilted view of the software is shown from the same side', async () => {
  const { page, server } = await open({ freeTurn: false });
  await server.read('view.affine');
  // A camera to the right and above, which lies on its side.
  const tilted = page.evaluate('(() => { const d = ScCamera.level(1.5, 0.6); return ScCamera.turned(d, d.b, 0.3); })()');
  const { r, u, b } = tilted;
  await server.write('view.affine', [...[0, 1, 2].flatMap((k) => [r[k], u[k], b[k], b[k] * 50]), 0, 0, 0, 1]);
  page.settle();
  near(page.camera().b, [...b], 'side');
  assert(Math.abs(page.camera().r[2]) < 1e-6, 'upright');
});

test('a movement that ends while there is no model does not go on', async () => {
  const { page, server } = await open();
  page.send({ controls: withCap(page, { space_mouse_speed: 2 }) });
  await server.write('motion', true);
  page.send({ model: null });
  await server.write('motion', false);
  await page.load(CUBE);
  await server.read('view.affine');
  await server.write('view.affine', [1, 0, 0, 1, 0, 0, -1, -50, 0, 1, 0, 0, 0, 0, 0, 1]);
  page.settle();
  near(page.camera().origin, [-page.camera().scale, 0], 'as sent');
});
