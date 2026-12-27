// Tries the preview in a real VS Code window: `node test/window/run.js`. It needs a Mac with VS Code and SolidCraft, and
// takes about half a minute. The window opens in the background with its own settings, and closes at the end.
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
    'chat.disableAIFeatures': true, 'telemetry.telemetryLevel': 'off', 'update.mode': 'none', ...settings,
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

async function main() {
  const passed = (text) => console.log(`✔ ${text}`);
  fs.mkdirSync(inside('designs'));
  fs.mkdirSync(inside('solidcraft'));
  fs.copyFileSync(path.join(__dirname, '..', 'sample', 'sample.sc'), inside('designs', DESIGN));
  fs.writeFileSync(inside('designs', 'notes.txt'), 'text\n');
  writeSettings({});
  const port = await freePort();
  execFileSync('open', ['-g', '-n', '-a', 'Visual Studio Code', '--env', `SOLIDCRAFT_SETTINGS_DIR=${inside('solidcraft')}`, '--args',
    '--user-data-dir', inside('user'), '--extensions-dir', inside('extensions'), `--extensionDevelopmentPath=${ROOT}`,
    '--disable-workspace-trust', '--skip-welcome', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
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

  const menu = async (name) => {
    await click(await row(name), 'right');
    const labels = await until(`the menu of ${name} opens`, async () => {
      const found = await workbench.run(() => [document, ...[...document.querySelectorAll('*')].map((one) => one.shadowRoot).filter(Boolean)]
        .flatMap((one) => [...one.querySelectorAll('.monaco-menu .action-label')]).map((one) => one.textContent.trim()).filter(Boolean));
      return found.length && found;
    });
    for (const type of ['keyDown', 'keyUp']) {
      await workbench.call('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    await wait(500);
    return labels;
  };
  assert((await menu(DESIGN)).includes('Open in SolidCraft'));
  assert(!(await menu('notes.txt')).includes('Open in SolidCraft'));
  passed('only a design has "Open in SolidCraft" in its right-click menu');

  assert.deepStrictEqual(preview.errors, []);
  passed('the tab reports no errors');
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
