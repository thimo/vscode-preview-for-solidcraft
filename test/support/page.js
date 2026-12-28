// A stand-in for the page of the preview tab. The real scripts of the tab run in it with node:vm. The test sets the time,
// the answers of fetch() and the pictures, and reads what the scripts sent to WebGL and to the extension.
const fs = require('fs');
const Module = require('module');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');

/** The HTML of the preview tab as extension.js writes it. */
function tabHtml() {
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'vscode' ? { Uri: { file: (fsPath) => fsPath } } : original.call(this, request, ...rest);
  };
  try {
    const { page } = require('../../extension.js');
    return page({ cspSource: 'source', asWebviewUri: (file) => path.basename(file) }, 'part.sc');
  } finally {
    Module._load = original;
  }
}

const HTML = tabHtml();
const SCRIPTS = [...HTML.matchAll(/<script [^>]*src="([^"]+)"/g)].map((found) => found[1]);
const sources = new Map();
function script(name) {
  if (!sources.has(name)) {
    const file = path.join(ROOT, name);
    sources.set(name, new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }));
  }
  return sources.get(name);
}

class Element {
  constructor(tag) {
    this.tag = tag;
    this.listeners = {};
    this.attributes = {};
    this.style = {};
    this.children = [];
    this.parentElement = null;
    this.hidden = false;
    this.text = '';
    this.captured = null;
    // Where the element is in the tab, and its size.
    this.rect = { left: 0, top: 0, width: 0, height: 0 };
    const classes = new Set();
    this.classList = {
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    };
  }
  get clientWidth() {
    return this.rect.width;
  }
  get clientHeight() {
    return this.rect.height;
  }
  get textContent() {
    return this.text;
  }
  set textContent(value) {
    this.text = String(value);
  }
  getBoundingClientRect() {
    return { ...this.rect };
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  toggleAttribute(name, on) {
    if (name === 'hidden') {
      this.hidden = on;
    }
    if (on) {
      this.attributes[name] = '';
    } else {
      delete this.attributes[name];
    }
  }
  append(child) {
    const old = child.parentElement;
    if (old) {
      old.children.splice(old.children.indexOf(child), 1);
    }
    child.parentElement = this;
    this.children.push(child);
  }
  replaceWith(other) {
    const parent = this.parentElement;
    parent.children[parent.children.indexOf(this)] = other;
    other.parentElement = parent;
    this.parentElement = null;
  }
  setPointerCapture(pointer) {
    this.captured = pointer;
  }
  addEventListener(type, listener) {
    (this.listeners[type] = this.listeners[type] || []).push(listener);
  }
  /** Sends an event with these properties, and returns it. */
  send(type, properties = {}) {
    const event = {
      type, button: 0, pointerId: 1, clientX: 0, clientY: 0, timeStamp: 0, shiftKey: false, ctrlKey: false, metaKey: false,
      altKey: false, prevented: false,
      preventDefault() {
        this.prevented = true;
      },
      ...properties,
    };
    (this.listeners[type] || []).forEach((listener) => listener(event));
    return event;
  }
}

/** WebGL2, which keeps what is drawn: one entry in `frames` for each time the canvas is cleared. */
class WebGl {
  constructor(page) {
    this.page = page;
    this.frames = [];
    this.live = new Set();
    this.made = 0;
    this.state = { BLEND: false, depthMask: true };
    this.uniforms = {};
    this.array = null;
    this.buffers = {};
    this.arrays = new Map();
  }
  make(kind) {
    const made = { kind, id: ++this.made };
    this.live.add(made);
    return made;
  }
  createProgram() {
    return {};
  }
  createShader(type) {
    return { type };
  }
  shaderSource() {}
  compileShader() {}
  attachShader() {}
  bindAttribLocation() {}
  linkProgram() {}
  getProgramParameter() {
    return this.page.links;
  }
  getProgramInfoLog() {
    return 'a fault in a shader';
  }
  isContextLost() {
    return this.page.lost;
  }
  getUniformLocation(_program, name) {
    return name;
  }
  createBuffer() {
    return this.make('buffer');
  }
  deleteBuffer(buffer) {
    this.live.delete(buffer);
  }
  bindBuffer(target, buffer) {
    this.buffers[target] = buffer;
  }
  bufferData(target, data) {
    this.buffers[target].data = data;
  }
  createVertexArray() {
    const made = this.make('array');
    this.arrays.set(made, { attributes: {}, indices: null });
    return made;
  }
  deleteVertexArray(array) {
    this.live.delete(array);
  }
  bindVertexArray(array) {
    this.array = array;
    delete this.buffers.ELEMENT_ARRAY_BUFFER;
  }
  enableVertexAttribArray() {}
  vertexAttribPointer(slot) {
    this.arrays.get(this.array).attributes[slot] = this.buffers.ARRAY_BUFFER;
  }
  viewport(...args) {
    this.viewportNow = args;
  }
  clearColor() {}
  depthMask(on) {
    this.state.depthMask = on;
  }
  clear() {
    this.frames.push({ viewport: this.viewportNow, draws: [] });
  }
  enable(name) {
    this.state[name] = true;
  }
  disable(name) {
    this.state[name] = false;
  }
  depthFunc() {}
  blendFunc() {}
  polygonOffset(factor, units) {
    this.state.offset = [factor, units];
  }
  useProgram() {}
  uniformMatrix3fv(name, _transpose, values) {
    this.frames.at(-1).turn = [...values];
  }
  uniform4f(name, ...values) {
    if (name === 'frame') {
      this.frames.at(-1).frame = values;
    } else {
      this.uniforms[name] = values;
    }
  }
  uniform4fv(name, values) {
    this.uniforms[name] = [...values];
  }
  uniform1f(name, value) {
    this.frames.at(-1)[name] = value;
  }
  uniform1i(name, value) {
    this.uniforms[name] = value;
  }
  drawElements(mode, count) {
    this.frames.at(-1).draws.push({
      mode, count, color: this.uniforms.color, plain: this.uniforms.plain, blend: this.state.BLEND,
      depthMask: this.state.depthMask, offset: this.state.offset, array: this.arrays.get(this.array),
    });
  }
  drawArrays(mode, _first, count) {
    this.frames.at(-1).draws.push({ mode, count, color: this.uniforms.color, plain: this.uniforms.plain, array: this.arrays.get(this.array) });
  }
}
for (const name of ['VERTEX_SHADER', 'FRAGMENT_SHADER', 'LINK_STATUS', 'ARRAY_BUFFER', 'ELEMENT_ARRAY_BUFFER', 'STATIC_DRAW', 'FLOAT',
  'COLOR_BUFFER_BIT', 'DEPTH_BUFFER_BIT', 'DEPTH_TEST', 'LEQUAL', 'ONE', 'ONE_MINUS_SRC_ALPHA', 'POLYGON_OFFSET_FILL', 'BLEND',
  'TRIANGLES', 'UNSIGNED_INT', 'LINES']) {
  WebGl.prototype[name] = name;
}

/**
 * A new page with the scripts `scripts` of the tab, or all of them. The tab is 800 by 600 pixels and starts 10 pixels from
 * the left and 20 from the top.
 */
function openPage({ scripts = SCRIPTS, platform = 'MacIntel', pixels = 1 } = {}) {
  const page = {
    posted: [], frames: [], time: 1000, webgl: true, links: true, lost: false, fetches: [], pictures: {}, decodes: [],
    resized: [], scripts: SCRIPTS, sockets: [],
  };
  let callbacks = [];
  let timers = [];
  const window = new Element('window');
  window.devicePixelRatio = pixels;

  const byId = {};
  for (const [whole, tag, id] of HTML.matchAll(/<(\w+)[^>]*?\sid="([\w-]+)"[^>]*>/g)) {
    byId[id] = new Element(tag);
    byId[id].id = id;
    byId[id].hidden = /\shidden[\s>]/.test(whole);
  }
  const stage = new Element('div');
  const corner = new Element('div');
  const size = { left: 10, top: 20, width: 800, height: 600 };
  stage.rect = { ...size };
  byId.model.rect = { ...size };
  byId.axes.rect = { left: 700, top: 8, width: 104, height: 104 };
  corner.append(byId.axes);
  stage.append(byId.picture);
  stage.append(byId.model);
  byId.picture.alt = 'Preview of part.sc';
  byId.picture.src = '';
  Object.assign(page, { window, stage, corner });

  class Picture extends Element {
    constructor() {
      super('img');
      this.src = '';
      this.naturalWidth = 0;
      this.naturalHeight = 0;
    }
    /** Waits until the test calls decoded() for this address. */
    decode() {
      return new Promise((resolve, reject) => {
        page.decodes.push({ address: this.src, picture: this, resolve, reject });
      });
    }
  }

  function canvasForPicture() {
    const canvas = new Element('canvas');
    let drawn = null;
    canvas.getContext = () => ({
      drawImage: (picture) => (drawn = picture),
      // The pixels of the picture, scaled to the canvas: its rectangles of `opaque`, each with an alpha value.
      getImageData: () => {
        const data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
        const byX = canvas.width / drawn.naturalWidth;
        const byY = canvas.height / drawn.naturalHeight;
        for (const [x0, y0, x1, y1, alpha = 255] of page.pictures[drawn.src].opaque) {
          for (let y = Math.round(y0 * byY); y < Math.round(y1 * byY); y++) {
            for (let x = Math.round(x0 * byX); x < Math.round(x1 * byX); x++) {
              data[(y * canvas.width + x) * 4 + 3] = alpha;
            }
          }
        }
        return { data };
      },
    });
    return canvas;
  }

  const gl = new WebGl(page);
  page.gl = gl;
  byId.model.getContext = (kind) => (page.webgl && kind === 'webgl2' ? gl : null);

  const sandbox = {
    window,
    document: {
      getElementById: (id) => (id === 'picture' ? stage.children.find((child) => child.tag === 'img') : byId[id] || null),
      createElement: canvasForPicture,
      createElementNS: (_space, tag) => new Element(tag),
    },
    navigator: { platform },
    acquireVsCodeApi: () => ({ postMessage: (message) => page.posted.push(JSON.parse(JSON.stringify(message))) }),
    requestAnimationFrame: (callback) => callbacks.push(callback),
    setTimeout: (callback, delay = 0) => {
      const timer = { callback, delay };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => (timers = timers.filter((one) => one !== timer)),
    fetch: (address) => new Promise((resolve, reject) => page.fetches.push({ address, resolve, reject })),
    Image: Picture,
    WebSocket: class {
      constructor(address, protocol) {
        Object.assign(this, { address, protocol, sent: [], closed: false });
        page.sockets.push(this);
      }
      send(text) {
        this.sent.push(JSON.parse(text));
      }
      close() {
        this.closed = true;
        this.onclose();
      }
    },
    ResizeObserver: class {
      constructor(callback) {
        this.callback = callback;
      }
      observe(element) {
        page.resized.push({ element, callback: this.callback });
      }
    },
    TextDecoder,
    console,
  };
  const context = vm.createContext(sandbox);
  for (const name of scripts) {
    script(name).runInContext(context);
  }
  /** The value of an expression in the page, such as `ScControls.resolve()`. */
  page.evaluate = (code) => vm.runInContext(code, context);
  page.byId = (id) => sandbox.document.getElementById(id);

  /** Lets time pass and draws the frames that were asked for. */
  page.frame = (milliseconds = 16) => {
    page.time += milliseconds;
    const due = callbacks;
    callbacks = [];
    due.forEach((callback) => callback(page.time));
  };
  page.waiting = () => callbacks.length > 0;
  /** Draws frames until none is asked for any more. */
  page.settle = () => {
    for (let n = 0; callbacks.length; n++) {
      if (n > 1000) {
        throw new Error('The page never stops drawing.');
      }
      page.frame();
    }
  };
  /** Lets the promises of the page go on, without running its timers. */
  page.promises = () => new Promise((resolve) => setImmediate(resolve));
  /** Runs the timers of at most `longest` milliseconds, one round. */
  page.tick = async (longest = Infinity) => {
    const due = timers.filter(({ delay }) => delay <= longest);
    timers = timers.filter((timer) => !due.includes(timer));
    due.forEach(({ callback }) => callback());
    await page.promises();
  };
  /** The times of the timers that wait. */
  page.delays = () => timers.map(({ delay }) => delay);
  /** Lets the page finish what it does without waiting. */
  page.flush = async () => {
    await page.promises();
    while (timers.some(({ delay }) => !delay)) {
      await page.tick(0);
    }
  };
  /** A message from the extension. */
  page.send = (data) => window.send('message', { data });

  /** Answers the oldest fetch(), or the one at `index`, with a file. */
  page.answer = (file, { ok = true, index = 0 } = {}) => {
    const [request] = page.fetches.splice(index, 1);
    request.resolve({ ok, arrayBuffer: async () => file });
  };
  /** Sends a model, lets the page read it and draws it. */
  page.load = async (file) => {
    page.send({ model: `model?${page.time}` });
    page.answer(file);
    await page.flush();
    page.settle();
  };
  /**
   * Finishes a picture that the page is decoding. `picture` has its width and height, and in `opaque` the rectangles
   * [x0, y0, x1, y1, alpha] that are drawn in it.
   */
  page.decoded = async (address, picture = { width: 800, height: 600, opaque: [] }) => {
    const [request] = page.decodes.splice(page.decodes.findIndex((one) => one.address === address), 1);
    page.pictures[address] = picture;
    request.picture.naturalWidth = picture.width;
    request.picture.naturalHeight = picture.height;
    request.resolve();
    await page.promises();
  };
  page.failDecode = async (address) => {
    const [request] = page.decodes.splice(page.decodes.findIndex((one) => one.address === address), 1);
    request.reject(new Error('not a picture'));
    await page.promises();
  };
  page.resize = (width, height) => {
    for (const element of [stage, byId.model]) {
      element.rect = { ...element.rect, width, height };
    }
    page.resized.forEach(({ callback }) => callback());
  };

  /**
   * The camera of the last frame that was drawn: the directions `r`, `u` and `b`, the pixels per unit `scale`, and in
   * `origin` where the middle of the model is, in pixels from the middle of the tab, to the right and up.
   */
  page.camera = () => {
    const { turn, frame, viewport } = gl.frames.at(-1);
    const [width, height] = [viewport[2] / window.devicePixelRatio, viewport[3] / window.devicePixelRatio];
    return {
      r: [turn[0], turn[3], turn[6]],
      u: [turn[1], turn[4], turn[7]],
      b: [turn[2], turn[5], turn[8]],
      scale: (frame[0] * width) / 2,
      origin: [(frame[2] * width) / 2, (frame[3] * height) / 2],
    };
  };
  return page;
}

module.exports = { openPage, HTML, SCRIPTS };
