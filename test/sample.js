// Reads a design that SolidCraft saved, and the model that it exported. The other tests make their own files, so only these
// show that the extension reads what SolidCraft writes. sample.json is the script that made the design: a plate with a hole
// and two rounded corners, a see-through block on it, and a hidden body that is higher than both.
const assert = require('assert');
const test = require('node:test');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const ScGlb = require('../glb.js');
const { readEntry } = require('../sczip.js');

const DESIGN = path.join(__dirname, 'sample', 'sample.sc');
const MODEL = path.join(__dirname, 'sample', 'sample.glb');

/** The extension with the real programs of this computer, and without settings in VS Code. */
function loadExtension() {
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'vscode' ? { workspace: { getConfiguration: () => ({ get: () => undefined }) } } : original.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve('../extension.js')];
    return require('../extension.js');
  } finally {
    Module._load = original;
  }
}

function near(value, expected, tolerance, message) {
  expected.forEach((n, i) => assert(Math.abs(value[i] - n) <= tolerance, `${message}: [${value}] is not [${expected}]`));
}

/** Checks the model in `file` against the sizes in sample.json. A GLB file has metres, and the design has millimetres. */
function checkModel(file) {
  const bodies = ScGlb.readGlb(Uint8Array.from(fs.readFileSync(file)).buffer);
  assert.strictEqual(bodies.length, 2, 'the hidden body is left out');
  const mm = (values) => [...values].map((n) => n * 1000);
  // The edge lines of the plate that stand upright at one place, before the model moves to the middle.
  const lines = mm(ScGlb.edgeLines(bodies[0]));
  const upright = (x, y) => {
    let length = 0;
    for (let i = 0; i < lines.length; i += 6) {
      const [ax, ay, az, bx, by, bz] = lines.slice(i, i + 6);
      if ([ax - x, bx - x, ay - y, by - y].every((n) => Math.abs(n) < 0.001)) {
        length += Math.abs(bz - az);
      }
    }
    return length;
  };
  near([upright(0, 0), upright(0, 24)], [6, 6], 0.001, 'the sharp corners have a line');
  near([upright(36, 0), upright(40, 4), upright(36, 24), upright(40, 20)], [0, 0, 0, 0], 0.001, 'the rounded corners have no line');

  const { middle, size } = ScGlb.centre(bodies);
  near(mm(middle), [20, 12, 9], 0.01, 'middle');
  near(mm(size), [20, 12, 9], 0.01, 'half the size');

  const [plate, block] = bodies.map((body) => body.color);
  assert(plate[2] > plate[1] && plate[1] > plate[0], 'the plate is blue');
  assert(block[0] > block[1] && block[1] > block[2], 'the block is orange');
  near([plate[3], block[3]], [1, 0.5], 0.01, 'only the block is see-through');
}

test('the small picture is read from a design that SolidCraft saved', () => {
  const picture = readEntry(fs.readFileSync(DESIGN), 'cache/thumbnail.png');
  assert.strictEqual(picture.subarray(1, 4).toString(), 'PNG');
  assert(picture.readUInt32BE(16) > 0 && picture.readUInt32BE(20) > 0);
});

test('the model that SolidCraft exported is read', () => checkModel(MODEL));

const extension = loadExtension();

test('the installed SolidCraft exports the design in the same way', { skip: !extension.findCli() && 'SolidCraft is not installed' }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-preview-sample-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  checkModel(await extension.exportedModel(DESIGN, folder));
});
