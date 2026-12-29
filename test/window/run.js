// Tries the preview in a real VS Code window: `node test/window/run.js`. It needs a Mac with VS Code and SolidCraft, and
// takes about a minute. The window opens in the background with its own settings, and closes at the end.
//
// The mouse is moved through the debugging port of the window. What the preview does is read from pictures of
// the tab: the plate of the sample is blue, and the block on it is orange.
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..', '..');
const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-preview-window-')));
const inside = (...names) => path.join(folder, ...names);
// The brackets in the name have a meaning in a search pattern, which once kept a saved design from loading again.
const DESIGN = 'part [v2].sc';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `check` gives something, and returns that. */
async function until(what, check, seconds = 20) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await check();
    if (found) {
      return found;
    }
    assert(Date.now() < end, `${what}: this did not happen within ${seconds} seconds`);
    await wait(200);
  }
}

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** A connection to one page of the window. */
async function connect({ webSocketDebuggerUrl }) {
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  const waiting = new Map();
  const page = { contexts: [], errors: [], close: () => socket.close() };
  let last = 0;
  // Without an answer, the test would stop halfway without a message.
  socket.onclose = () => {
    waiting.forEach(([, reject]) => reject(new Error('The window closed during the test.')));
    waiting.clear();
  };
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) {
      const [resolve, reject] = waiting.get(id);
      waiting.delete(id);
      return error ? reject(new Error(error.message)) : resolve(result);
    }
    if (method === 'Runtime.executionContextCreated') {
      page.contexts.push(params.context.id);
    } else if (method === 'Runtime.exceptionThrown') {
      page.errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
      page.errors.push(params.entry.text);
    }
  };
  page.call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) {
        reject(new Error('The window is closed.'));
        return;
      }
      waiting.set(++last, [resolve, reject]);
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  /** Runs the function `code` in the page with `args`, and returns its result. */
  page.run = async (code, ...args) => {
    const { result, exceptionDetails } = await page.call('Runtime.evaluate', {
      contextId: page.context, expression: `(${code})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true,
    });
    assert(!exceptionDetails, exceptionDetails && (exceptionDetails.exception?.description || exceptionDetails.text));
    return result.value;
  };
  return page;
}

function writeSettings(settings) {
  fs.mkdirSync(inside('user', 'User'), { recursive: true });
  fs.writeFileSync(inside('user', 'User', 'settings.json'), JSON.stringify({
    'workbench.startupEditor': 'none', 'workbench.colorTheme': 'Light Modern', 'window.autoDetectColorScheme': false,
    'window.menuStyle': 'custom', 'workbench.secondarySideBar.defaultVisibility': 'hidden',
    'chat.disableAIFeatures': true, 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
    // The tabs belong to a git branch, for the test of the overview.
    'scm.workingSets.enabled': true, 'scm.workingSets.default': 'empty', ...settings,
  }));
}

/** The kept 3D models of this window. */
function models() {
  const storage = inside('user', 'User', 'globalStorage');
  const all = fs.existsSync(storage) ? fs.readdirSync(storage, { recursive: true }) : [];
  return all.filter((name) => name.endsWith('.glb') && !name.endsWith('.part.glb'));
}

/** The pixels of a PNG file as VS Code makes it: 8 bits per colour, and not interlaced. */
function readPng(file) {
  const [width, height, channels] = [file.readUInt32BE(16), file.readUInt32BE(20), file[25] === 6 ? 4 : 3];
  const parts = [];
  for (let start = 8; start < file.length; start += file.readUInt32BE(start) + 12) {
    if (file.toString('latin1', start + 4, start + 8) === 'IDAT') {
      parts.push(file.subarray(start + 8, start + 8 + file.readUInt32BE(start)));
    }
  }
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const row = width * channels;
  const data = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const at = y * row + x;
      const left = x < channels ? 0 : data[at - channels];
      const up = y ? data[at - row] : 0;
      const corner = y && x >= channels ? data[at - row - channels] : 0;
      const guess = left + up - corner;
      const [a, b, c] = [left, up, corner].map((n) => Math.abs(guess - n));
      const nearest = a <= b && a <= c ? left : b <= c ? up : corner;
      data[at] = raw[y * (row + 1) + 1 + x] + [0, left, up, (left + up) >> 1, nearest][filter];
    }
  }
  return { width, height, channels, data };
}

/** Where the blue and the orange are in a picture, as parts of its size. The strip with the buttons is left out. */
function colours({ width, height, channels, data }, strip) {
  const found = { blue: 0, orange: 0, left: 1, right: 0, top: 1, bottom: 0, block: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [red, , blue] = data.subarray((y * width + x) * channels);
      if (Math.abs(red - blue) > 30 && !(x / width > strip.left && y / height < strip.bottom)) {
        found[blue > red ? 'blue' : 'orange'] += 1 / (width * height);
        found.block += blue > red ? 0 : x / width / (width * height);
        found.left = Math.min(found.left, x / width);
        found.right = Math.max(found.right, x / width);
        found.top = Math.min(found.top, y / height);
        found.bottom = Math.max(found.bottom, y / height);
      }
    }
  }
  // Where the middle of the orange block is between the left and the right of the model.
  /** The colour at a place in the model, as parts of its width and height. */
  found.colour = (across, down) => {
    const x = Math.round((found.left + across * (found.right - found.left)) * width);
    const y = Math.round((found.top + down * (found.bottom - found.top)) * height);
    return [...data.subarray((y * width + x) * channels).subarray(0, 3)];
  };
  found.block = (found.block / found.orange - found.left) / (found.right - found.left);
  return found;
}

const SHOWN = () => Object.fromEntries(['model', 'picture', 'missing', 'note', 'axes', 'home', 'around', 'loading']
  .map((id) => [id, document.getElementById(id).getClientRects().length > 0]));

/** What changed between two looks at the model: `turn`, `move`, `zoom in`, `zoom out` or `nothing`. */
function change(before, after) {
  const size = (look) => [look.right - look.left, look.bottom - look.top];
  const [[w1, h1], [w2, h2]] = [size(before), size(after)];
  const [wide, high] = [w2 / w1, h2 / h1];
  if (Math.abs(wide - high) > 0.02 || Math.abs(after.block - before.block) > 0.05) {
    return 'turn';
  }
  if (Math.abs(wide - 1) > 0.02) {
    return wide > 1 ? 'zoom in' : 'zoom out';
  }
  return Math.abs(after.left - before.left) + Math.abs(after.top - before.top) > 0.01 ? 'move' : 'nothing';
}

let workbench;
const passed = (text) => console.log(`✔ ${text}`);

async function main() {
  fs.mkdirSync(inside('designs'));
  fs.mkdirSync(inside('solidcraft'));
  fs.copyFileSync(path.join(__dirname, '..', 'sample', 'sample.sc'), inside('designs', DESIGN));
  fs.writeFileSync(inside('designs', 'notes.txt'), 'text\n');
  // For the overview: a folder with two designs, and one that git ignores.
  for (const names of [['clips', 'left.sc'], ['clips', 'right.sc'], ['tries', 'try.sc']]) {
    fs.mkdirSync(inside('designs', names[0]), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', 'sample', 'sample.sc'), inside('designs', ...names));
  }
  fs.writeFileSync(inside('designs', '.gitignore'), 'tries/\n');
  execFileSync('git', ['init', '-q', '-b', 'main', inside('designs')]);
  execFileSync('git', ['-C', inside('designs'), '-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    'commit', '-q', '--allow-empty', '-m', 'Start']);
  writeSettings({});
  const port = await freePort();
  execFileSync('open', ['-g', '-n', '-a', 'Visual Studio Code', '--env', `SOLIDCRAFT_SETTINGS_DIR=${inside('solidcraft')}`, '--args',
    '--user-data-dir', inside('user'), '--extensions-dir', inside('extensions'), `--extensionDevelopmentPath=${ROOT}`,
    '--disable-workspace-trust', '--skip-welcome', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    // The window is not shown, unless SHOW=1 is set to watch the test.
    ...(process.env.SHOW ? [] : ['--hidden-window', `--extensionTestsPath=${path.join(__dirname, 'stay-open.js')}`]),
    // A real 3D mouse on this computer must not move the model during the test.
    '--host-resolver-rules=MAP 127.51.68.120 ~NOTFOUND',
    `--remote-debugging-port=${port}`, '--new-window', inside('designs')]);
  const targets = async () => {
    try {
      return await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    } catch (_) {
      return [];
    }
  };
  workbench = await connect(await until('VS Code starts', async () => (await targets()).find((one) => one.type === 'page')));

  const mouse = (type, x, y, more) => workbench.call('Input.dispatchMouseEvent', { type, x, y, ...more });
  const click = async ([x, y], button = 'left') => {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, { button, clickCount: 1 });
    await mouse('mouseReleased', x, y, { button, clickCount: 1 });
  };
  const row = (name) => until(`${name} is in the explorer`, () => workbench.run((wanted) => {
    const found = [...document.querySelectorAll('.explorer-folders-view .monaco-list-row')].find((one) => one.textContent.trim() === wanted);
    const box = found && found.getBoundingClientRect();
    return box && [box.x + 60, box.y + box.height / 2];
  }, name));

  // While VS Code is still starting, a click has no effect or opens the design as text. The other file takes its place then.
  await until('the design opens in the preview', async () => {
    await click(await row('notes.txt'));
    await wait(300);
    await click(await row(DESIGN));
    await wait(1200);
    return workbench.run(() => [...document.querySelectorAll('iframe.webview')].some((one) => one.getClientRects().length));
  });
  const preview = await until('the preview opens', async () => {
    for (const target of (await targets()).filter((one) => one.type === 'iframe')) {
      const page = await connect(target);
      await page.call('Runtime.enable');
      await page.call('Log.enable');
      for (page.context of page.contexts) {
        if (await page.run(() => typeof ScGlb === 'object' && !!document.getElementById('model')).catch(() => false)) {
          return page;
        }
      }
      page.close();
    }
    return null;
  });
  await until('the 3D model is shown', async () => {
    const shown = await preview.run(SHOWN);
    return shown.model && !shown.loading;
  });
  // The place of the tab in the window, which the pictures and the mouse need.
  let tab;
  const measure = async () => {
    tab = await workbench.run(() => {
      const box = [...document.querySelectorAll('iframe.webview')].find((one) => one.getClientRects().length).getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    });
  };
  await measure();
  // The explorer shows a tooltip over the tab while the mouse is on a file.
  await mouse('mouseMoved', tab.x + tab.width / 2, tab.y + tab.height - 10);
  const strip = await preview.run(() => {
    const [button, axes] = ['open', 'axes'].map((id) => document.getElementById(id).getBoundingClientRect());
    return { left: (button.left - 5) / innerWidth, bottom: (axes.bottom + 5) / innerHeight };
  });
  /** Waits until the tab no longer changes, and tells where the colours are. */
  const look = async () => {
    let last;
    const data = await until('the tab comes to rest', async () => {
      await wait(300);
      await measure();
      const before = last;
      last = (await workbench.call('Page.captureScreenshot', { format: 'png', clip: { ...tab, scale: 0.5 } })).data;
      return last === before && last;
    });
    const found = colours(readPng(Buffer.from(data, 'base64')), strip);
    assert(found.blue > 0.01 && found.orange > 0.001, `the plate and the block are in the tab: ${JSON.stringify(found)}`);
    return found;
  };
  const first = await look();
  assert(first.blue > 0.05 && first.orange > 0.01, `the plate and the block are drawn: ${JSON.stringify(first)}`);
  assert(first.left > 0 && first.right < 1 && first.top > 0 && first.bottom < 1, 'the model fits in the tab');
  assert(Math.max(first.right - first.left, first.bottom - first.top) > 0.6, 'the model fills most of the tab');
  // Only from left to right: the preview puts the middle of the box around the model there, and that box is higher than the
  // model at the back.
  assert(Math.abs(first.left + first.right - 1) < 0.02, 'the model is in the middle');
  assert.deepStrictEqual(await preview.run(SHOWN), {
    model: true, picture: false, missing: false, note: false, axes: true, home: true, around: true, loading: false,
  });
  passed('a design opens as a 3D model in its own colours, in the middle of the tab');

  // Four places in the foot of the block. The blue of the plate makes the orange grey there, as in SolidCraft.
  for (const [across, down] of [[0.6, 0.557], [0.64, 0.6], [0.7, 0.6], [0.74, 0.557]]) {
    const [red, , blue] = first.colour(across, down);
    assert(Math.abs(red - blue) < 30, `the plate is visible under the see-through block: ${first.colour(across, down)}`);
  }
  passed('the plate is visible through the block that stands on it');

  const places = await preview.run(() => ['open', 'again', 'home', 'around', 'axes'].map((id) => {
    const box = document.getElementById(id).getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return { id, width: box.width, inTab: box.left >= 0 && box.top >= 0 && box.right <= innerWidth, onTop: !!top && document.getElementById(id).contains(top) };
  }));
  for (const place of places) {
    assert(place.width > 10 && place.inTab && place.onTop, `the button can be clicked: ${JSON.stringify(place)}`);
  }
  passed('the axis widget and the buttons are in the tab, and nothing covers them');

  const at = (x, y) => [tab.x + tab.width * x, tab.y + tab.height * y];
  const button = async (id) => {
    const box = await preview.run((name) => {
      const { x, y, width, height } = document.getElementById(name).getBoundingClientRect();
      return [x + width / 2, y + height / 2];
    }, id);
    await click([tab.x + box[0], tab.y + box[1]]);
  };
  const home = async () => {
    await button('home');
    return look();
  };
  /** Does `act` from the Iso view, and tells what it did with the model. */
  const effect = async (act) => {
    const before = await home();
    await act();
    return change(before, await look());
  };
  const drag = (which, modifiers = 0) => async () => {
    const [[x, y], buttons] = [at(0.4, 0.6), { left: 1, right: 2, middle: 4 }[which]];
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, { button: which, buttons, modifiers, clickCount: 1 });
    for (let step = 1; step <= 4; step++) {
      await mouse('mouseMoved', x + step * 15, y + step * 8, { button: which, buttons, modifiers });
    }
    await mouse('mouseReleased', x + 60, y + 32, { button: which, modifiers, clickCount: 1 });
  };
  const wheel = (deltaY) => () => mouse('mouseWheel', ...at(0.5, 0.5), { deltaX: 0, deltaY });

  assert.strictEqual(await effect(drag('right')), 'turn');
  assert.strictEqual(await effect(drag('left')), 'turn');
  assert.strictEqual(await effect(drag('middle')), 'move');
  passed('dragging turns and moves the model, as in the table of the README');

  assert.strictEqual(await effect(() => button('around')), 'turn');
  const again = await home();
  assert(Math.abs(again.left - first.left) < 0.01 && Math.abs(again.bottom - first.bottom) < 0.01, 'the house button gives the first view');
  passed('the half-turn button turns the model, and the house button brings it back');

  writeSettings({ 'previewForSolidcraft.controls': 'blender', 'previewForSolidcraft.scrolling': 'mouse' });
  await wait(1500);
  assert.strictEqual(await effect(drag('middle')), 'turn');
  const zooms = [await effect(wheel(-100)), await effect(wheel(100))];
  assert.deepStrictEqual([...zooms].sort(), ['zoom in', 'zoom out'], 'the mouse wheel zooms both ways');
  passed('a changed setting applies to the open preview, and the mouse wheel zooms');

  // SolidCraft replaces its settings file with a new one. With Turntable, a drag stops when the model is seen from above.
  const orbitStyle = async (free) => {
    const prefs = JSON.stringify({ preferences: { free_orbit: free } });
    fs.writeFileSync(inside('solidcraft', 'app.new'), `{"solidcraft.prefs": ${JSON.stringify(prefs)}}`);
    fs.renameSync(inside('solidcraft', 'app.new'), inside('solidcraft', 'app.ron'));
    await wait(1500);
  };
  const dragDown = async () => {
    const [x, y] = at(0.4, 0.3);
    await mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
    await mouse('mouseMoved', x, y + 200, { button: 'left', buttons: 1 });
    await mouse('mouseReleased', x, y + 200, { button: 'left', clickCount: 1 });
    await wait(300);
    // The axis widget shows how the model is turned.
    return preview.run(() => document.getElementById('axes').innerHTML);
  };
  await orbitStyle(false);
  await home();
  const above = await dragDown();
  assert.strictEqual(await dragDown(), above, 'Turntable stops above the model');
  await orbitStyle(true);
  assert.notStrictEqual(await dragDown(), above, 'Free goes over the top');
  passed('the orbit style that is set in SolidCraft applies to the open preview');

  const [kept] = models();
  const straight = await home();
  await drag('middle')();
  const turned = await look();
  assert.strictEqual(change(straight, turned), 'turn');
  const now = new Date();
  fs.utimesSync(inside('designs', DESIGN), now, now);
  await until('the saved design is exported again', () => models().length === 1 && models()[0] !== kept);
  await until('the new model is shown', async () => !(await preview.run(SHOWN)).loading);
  assert.strictEqual(change(turned, await look()), 'nothing');
  passed('a saved design is loaded again, and the model keeps its position');

  /** Right-clicks at a place, and tells what the menu has. Chooses `wanted` from it, or closes it. */
  /** The items of the open menu with their places, or false. */
  const menuOpen = async () => {
    const found = await workbench.run(() => [document, ...[...document.querySelectorAll('*')].map((one) => one.shadowRoot).filter(Boolean)]
      .flatMap((one) => [...one.querySelectorAll('.monaco-menu .action-label')])
      .map((one) => [one.textContent.trim(), one.getBoundingClientRect()])
      .map(([label, box]) => ({ label, place: [box.x + box.width / 2, box.y + box.height / 2] })).filter((one) => one.label));
    return found.length > 0 && found;
  };
  const menuAt = async (place, wanted) => {
    await click(place, 'right');
    const entries = await until('the menu opens', menuOpen);
    const labels = entries.map((one) => one.label);
    if (wanted) {
      assert(labels.includes(wanted), `${wanted} is in the menu: ${labels}`);
      // VS Code ignores a click in a menu that has just opened.
      await wait(700);
      if (!(await menuOpen())) {
        return menuAt(place, wanted);
      }
      await click(entries.find((one) => one.label === wanted).place);
      return labels;
    }
    for (const type of ['keyDown', 'keyUp']) {
      await workbench.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    await wait(500);
    return labels;
  };
  const menu = async (name, wanted) => menuAt(await row(name), wanted);
  assert((await menu(DESIGN)).includes('Open in SolidCraft'));
  assert(!(await menu('notes.txt')).includes('Open in SolidCraft'));
  passed('only a design has "Open in SolidCraft" in its right-click menu');

  // The address of the 3D mouse is blocked in this window, which the browser reports.
  assert.deepStrictEqual(preview.errors.filter((text) => !text.includes('ERR_NAME_NOT_RESOLVED')), []);
  passed('the tab reports no errors');

  await overview({ click, row, targets, menu, menuAt });
}

/** Tries the overview, from the menu of a folder and from the button in the preview. */
async function overview({ click, row, targets, menu, menuAt }) {
  const pageWith = (what) => until(what, async () => {
    for (const target of (await targets()).filter((one) => one.type === 'iframe')) {
      const page = await connect(target);
      await page.call('Runtime.enable');
      await page.call('Log.enable');
      for (page.context of page.contexts) {
        const title = await page.run(() => document.getElementById('search') && document.querySelector('h1').textContent).catch(() => null);
        if (title === what) {
          return page;
        }
      }
      page.close();
    }
    return null;
  });
  const shown = (page) => page.run(() => [...document.querySelectorAll('section')].filter((one) => !one.hidden).map((section) => [
    [...section.querySelectorAll('h2 button')].map((one) => one.textContent).join('/'),
    ...[...section.querySelectorAll('.tile')].filter((one) => !one.hidden).map((one) => one.querySelector('.title').textContent),
  ]));
  const loaded = (page, count) => until(`${count} pictures are shown`, () => page.run((wanted) =>
    [...document.querySelectorAll('.tile img')].filter((one) => one.complete && one.naturalWidth === 512 && one.clientWidth > 100).length === wanted, count));
  /** The middle of an element of the page in the window. */
  const placeOf = async (page, selector) => {
    const [x, y] = await page.run((wanted) => {
      const box = document.querySelector(wanted).getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    }, selector);
    const frame = await workbench.run(() => {
      const box = [...document.querySelectorAll('iframe.webview')].find((one) => one.getClientRects().length && one.getBoundingClientRect().width).getBoundingClientRect();
      return [box.x, box.y];
    });
    return [frame[0] + x, frame[1] + y];
  };

  // The button in the title of the preview shows the whole workspace.
  await click(await until('the button of the overview', () => workbench.run(() => {
    const found = document.querySelector('.editor-actions [aria-label^="Show SolidCraft Designs"]');
    const box = found && found.getBoundingClientRect();
    return box && box.width && [box.x + box.width / 2, box.y + box.height / 2];
  })));
  let all = await pageWith('SolidCraft Designs');
  await loaded(all, 3);
  assert.deepStrictEqual(await shown(all), [['designs', 'part [v2]'], ['clips', 'left', 'right']]);
  passed('the button in a preview shows all designs with their pictures, without those that git ignores');

  if (process.env.PICTURE) {
    const { data } = await workbench.call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(process.env.PICTURE, Buffer.from(data, 'base64'));
  }
  assert(await all.run(() => document.activeElement.id === 'search'), 'the search field has the focus');
  await click(await placeOf(all, '#search'));
  await workbench.call('Input.insertText', { text: 'CLIPS le' });
  await until('the search shows one design', async () => JSON.stringify(await shown(all)) === '[["clips","left"]]');
  assert.strictEqual(await all.run(() => document.getElementById('count').textContent), '1 design');
  await workbench.call('Input.insertText', { text: 'x' });
  await until('the search shows nothing', async () => (await shown(all)).length === 0);
  assert.strictEqual(await all.run(() => document.getElementById('none').textContent), 'No design has this name.');
  await all.run(() => {
    const search = document.getElementById('search');
    search.value = '';
    search.dispatchEvent(new Event('input'));
  });
  passed('the search field filters on the words of the name and the folder');

  const texts = (selector) => all.run((wanted) => [...document.querySelectorAll(wanted)].map((one) => one.textContent), selector);
  const press = async (key) => {
    for (const type of ['keyDown', 'keyUp']) {
      await workbench.call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { ArrowUp: 38, ArrowDown: 40, Enter: 13, Escape: 27 }[key] });
    }
  };
  const listOpen = () => all.run(() => !document.getElementById('folders').hidden);
  /** Chooses the first folder of the list, which has all designs. */
  const chooseAll = async () => {
    await click(await placeOf(all, '#folder'));
    await until('the list opens for all designs', listOpen);
    await click(await placeOf(all, '#folders > div'));
    await until('the list closes', async () => !(await listOpen()));
  };
  assert.deepStrictEqual(await texts('h2 .number'), ['3', '2'], 'a heading has the number of its folder');
  await click(await placeOf(all, '#folder'));
  await until('the list of folders opens', listOpen);
  assert.deepStrictEqual(await texts('#folders > div'), ['designs3', 'clips2']);
  if (process.env.PICTURE_LIST) {
    const { data } = await workbench.call('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(process.env.PICTURE_LIST, Buffer.from(data, 'base64'));
  }
  await click(await placeOf(all, '#folders > div:last-child'));
  await until('the chosen folder is shown', async () => JSON.stringify(await shown(all)) === '[["clips","left","right"]]');
  assert.deepStrictEqual([await texts('#folder'), await texts('#count'), await listOpen()], [['clips2'], ['2 designs'], false]);
  const allButton = () => all.run(() => document.getElementById('all').getClientRects().length > 0);
  assert(await allButton(), 'the button that shows all folders is there');
  await click(await placeOf(all, '#all'));
  await until('all designs are shown again', async () => (await shown(all)).length === 2);
  assert(!(await allButton()), 'the button is gone when no folder is chosen');
  await click(await placeOf(all, 'section:last-child h2 button:last-of-type'));
  await until('the folder of the heading is shown', async () => (await shown(all)).length === 1);
  await click(await placeOf(all, '#folder'));
  await until('the list opens again', listOpen);
  await press('Escape');
  await until('Escape closes the list', async () => !(await listOpen()));
  await chooseAll();
  await until('all designs are back', async () => (await shown(all)).length === 2);
  await click(await placeOf(all, '#folder'));
  await until('the list opens for the keyboard', listOpen);
  await press('ArrowDown');
  await press('Enter');
  await until('the keyboard chooses a folder', async () => (await shown(all)).length === 1);
  await chooseAll();
  await until('all designs are there', async () => (await shown(all)).length === 2);
  passed('a folder can be chosen in the list and in the headings, with the mouse and the keyboard');

  const order = async (n) => {
    await click(await placeOf(all, '#sort'));
    await until('the list of orders opens', () => all.run(() => !document.getElementById('orders').hidden));
    await click(await placeOf(all, `#orders > div:nth-child(${n})`));
  };
  const tiles = () => all.run(() => [...document.querySelectorAll('.tile')].filter((one) => one.getClientRects().length)
    .map((one) => [...one.querySelectorAll('.title, .folder')].map((part) => part.textContent).join(' in ')));
  const touch = (seconds, ...names) => fs.utimesSync(inside('designs', ...names), seconds, seconds);
  const seconds = Math.round(Date.now() / 1000);
  touch(seconds - 20, DESIGN);
  touch(seconds - 30, 'clips', 'right.sc');
  touch(seconds - 40, 'clips', 'left.sc');
  await order(2);
  await until('the last changed design is the first', async () => (await tiles()).join() === 'part [v2],right in clips,left in clips');
  assert.strictEqual(await all.run(() => document.querySelector('h2').getClientRects().length), 0, 'one list has no heading');
  await all.run(() => [...document.querySelectorAll('.tile')].find((one) => one.textContent.startsWith('right')).focus());
  touch(seconds, 'clips', 'left.sc');
  await until('a saved design becomes the first', async () => (await tiles()).join() === 'left in clips,part [v2],right in clips');
  assert.deepStrictEqual(await texts('.tile:focus .title'), ['right'], 'the tile keeps the focus');
  await click(await placeOf(all, '#folder'));
  await until('the list opens for the folder', listOpen);
  await click(await placeOf(all, '#folders > div:last-child'));
  await until('the folder filters the one list', async () => (await tiles()).join() === 'left in clips,right in clips');
  await chooseAll();
  await order(3);
  await until('the designs are in order of name', async () => (await tiles()).join() === 'left in clips,part [v2],right in clips');
  // With the keyboard, back to the folders.
  await press('ArrowDown');
  await until('the list of orders opens with the keyboard', () => all.run(() => document.activeElement.getAttribute('aria-checked') === 'true'));
  await press('ArrowUp');
  await press('ArrowUp');
  await press('Enter');
  await until('the headings are back', async () => (await texts('h2 .number')).join() === '3,2' && (await tiles()).join() === 'part [v2],left,right');
  passed('the designs can be in order of the last change and of name, over all folders or in one folder');

  const labels = await menuAt(await placeOf(all, '.tile'));
  assert.deepStrictEqual(labels, ['Open in SolidCraft']);
  passed('a tile has "Open in SolidCraft" in its right-click menu');

  // The path of the chosen folder changes when a design elsewhere makes another folder the shared one.
  await click(await placeOf(all, 'section:last-child h2 button:last-of-type'));
  await all.run((place) => {
    const folder = (path, name, level, end) => ({ path, name, level, count: 2, place: place + end });
    const design = { file: '/a.sc', title: 'a', folder: '', path: 'cad/designs/clips' };
    window.postMessage({
      folders: [folder('cad', 'cad', 0, '/..'), folder('cad/designs', 'designs', 1, ''), folder('cad/designs/clips', 'clips', 2, '/clips')],
      groups: [{ path: 'cad/designs', designs: [design, { ...design, file: '/b.sc', title: 'b', path: 'cad' }] }],
    });
  }, fs.realpathSync(inside('designs')));
  await until('the chosen folder is still chosen', async () => JSON.stringify(await shown(all)) === '[["designs/clips","a"]]');
  // The folder that held all designs before is now a choice of its own.
  await click(await placeOf(all, 'section:not([hidden]) h2 button'));
  await until('a folder above it is chosen in the heading', async () => (await texts('#folder'))[0].startsWith('designs'));
  assert.deepStrictEqual(await shown(all), [['designs', 'a']], 'the design outside the folder is not shown');
  await chooseAll();

  // The list stays open when the designs change.
  await click(await placeOf(all, '#folder'));
  await until('the list is open', listOpen);
  await press('ArrowDown');
  await press('ArrowDown');
  fs.copyFileSync(inside('designs', 'clips', 'left.sc'), inside('designs', 'clips', 'middle.sc'));
  await until('the new design is shown', async () => JSON.stringify((await shown(all))[1]) === '["clips","left","middle","right"]');
  assert.deepStrictEqual([await listOpen(), await texts('#folders > div'), await texts('#folders > :focus')], [true, ['designs4', 'clips3'], ['clips3']]);
  await press('Escape');
  await loaded(all, 4);
  passed('a new design appears in the open overview, which keeps the chosen folder and the open list');

  fs.mkdirSync(inside('more'));
  fs.copyFileSync(inside('designs', 'clips', 'left.sc'), inside('more', 'one.sc'));
  fs.copyFileSync(inside('designs', 'clips', 'left.sc'), inside('more', 'two.sc'));
  const names = async () => (await shown(all)).map(([name]) => name).join();
  fs.renameSync(inside('more'), inside('designs', 'more'));
  await until('the folder that is moved here is shown', async () => (await names()) === 'designs,clips,more');
  fs.renameSync(inside('designs', 'more'), inside('more'));
  await until('the folder that is moved away is gone', async () => (await names()) === 'designs,clips');
  passed('a folder that is moved here or away appears and disappears');

  // VS Code closes the tabs of a git branch and gives them back later, in the same way as when the window is loaded again.
  // It closes a window that runs tests when that is loaded again, so the test cannot do that.
  await click(await placeOf(all, 'section:last-child h2 button:last-of-type'));
  await order(2);
  await click(await placeOf(all, '#search'));
  await workbench.call('Input.insertText', { text: 'left' });
  await until('one design is left', async () => (await tiles()).join() === 'left in clips');
  // VS Code stores the state of a tab a moment later.
  await wait(1000);
  const { errors } = all;
  const overviewTabs = () => workbench.run(() => [...document.querySelectorAll('.tab')].filter((one) => one.textContent.includes('SolidCraft Designs')).length);
  const git = (...args) => execFileSync('git', ['-C', inside('designs'), ...args], { stdio: 'ignore' });
  git('switch', '-c', 'other');
  await until('the overview is closed with the branch', async () => (await overviewTabs()) === 0);
  all.close();
  git('switch', 'main');
  await until('the tab is back', async () => (await overviewTabs()) === 1);
  all = await pageWith('SolidCraft Designs');
  await until('the overview is back', async () => (await tiles()).join() === 'left in clips');
  assert.deepStrictEqual([await texts('#folder'), await all.run(() => document.getElementById('search').value)], [['clips3'], 'left']);
  assert.deepStrictEqual(errors, []);
  await all.run(() => {
    const search = document.getElementById('search');
    search.value = '';
    search.dispatchEvent(new Event('input'));
  });
  await chooseAll();
  await order(1);
  await loaded(all, 4);
  passed('the overview comes back with the git branch, with the chosen folder, the order and the search text');

  await click(await placeOf(all, 'section:last-child .tile'));
  await until('the preview of the tile opens', () => workbench.run(() =>
    [...document.querySelectorAll('.tab.active')].some((one) => one.textContent.includes('left.sc') && one.querySelector('.italic'))));
  // The explorer unfolds the folder of the design, which moves the rows below it.
  await row('left.sc');
  await wait(1000);
  passed('a click on a tile opens the preview of the design in the temporary tab, as in the explorer');

  await menu('tries', 'Show SolidCraft Designs');
  const tries = await pageWith('Designs in tries');
  await loaded(tries, 1);
  assert.deepStrictEqual(await shown(tries), [['tries', 'try']]);
  assert.deepStrictEqual([...all.errors, ...tries.errors], []);
  passed('the menu of a folder shows its designs, also when git ignores that folder');
}

if (process.platform !== 'darwin') {
  console.log('This test only runs on a Mac.');
} else {
  main().catch(async (error) => {
    console.error(`✖ ${error.stack}`);
    process.exitCode = 1;
    if (workbench) {
      try {
        const { data } = await workbench.call('Page.captureScreenshot', { format: 'png' });
        const picture = path.join(os.tmpdir(), 'sc-preview-window.png');
        fs.writeFileSync(picture, Buffer.from(data, 'base64'));
        console.error(`The window at that moment: ${picture}`);
      } catch (_) {
        // The window is gone, so there is no picture.
      }
    }
  }).finally(async () => {
    // Only the programs of this window have this folder in their command.
    const stop = (signal) => {
      try {
        execFileSync('pkill', [signal, '-f', `user-data-dir[ =]${inside('user')}`]);
        return true;
      } catch (_) {
        return false;
      }
    };
    stop('-TERM');
    for (let n = 0; n < 15 && stop('-0'); n++) {
      await wait(200);
    }
    // VS Code does not always stop when it is asked.
    stop('-KILL');
    await wait(300);
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    process.exit();
  });
}
