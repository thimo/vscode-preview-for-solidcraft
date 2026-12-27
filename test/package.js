// Checks that what package.json declares is what the code uses, and that build.py packs all that the extension loads.
const assert = require('assert');
const test = require('node:test');
const { spawnSync } = require('child_process');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const ScControls = require('../controls.js');
const { readEntry } = require('../sczip.js');
const { SCRIPTS, HTML } = require('./support/page.js');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const manifest = JSON.parse(read('package.json'));
const { contributes } = manifest;

/** Activates the extension with a stand-in for `vscode` that notes the names that the extension uses. */
function used() {
  const found = { commands: [], editors: [], settings: new Set(), opened: [] };
  const ignore = () => {};
  const vscode = {
    Uri: { file: (fsPath) => ({ fsPath }) },
    RelativePattern: class {},
    workspace: {
      getConfiguration: (section) => ({ get: (name) => void found.settings.add(`${section}.${name}`) }),
      onDidChangeConfiguration: ignore,
      createFileSystemWatcher: () => ({ onDidChange: ignore, onDidCreate: ignore, onDidDelete: ignore }),
    },
    window: { registerCustomEditorProvider: (type) => found.editors.push(type) },
    commands: { registerCommand: (name) => found.commands.push(name) },
  };
  const original = Module._load;
  Module._load = function (request, ...rest) {
    return request === 'vscode' ? vscode : original.call(this, request, ...rest);
  };
  try {
    delete require.cache[require.resolve('../extension.js')];
    const extension = require('../extension.js');
    extension.activate({ subscriptions: [], globalStorageUri: { fsPath: path.join(os.tmpdir(), 'not-used') } });
    extension.findCli();
  } finally {
    Module._load = original;
  }
  return found;
}

const names = used();

test('the commands of package.json are those that the extension registers', () => {
  const declared = contributes.commands.map((command) => command.command);
  assert.deepStrictEqual([...names.commands].sort(), [...declared].sort());
  for (const [menu, entries] of Object.entries(contributes.menus)) {
    for (const entry of entries) {
      assert(declared.includes(entry.command), `${menu} has the unknown command ${entry.command}`);
    }
  }
});

test('the view type of package.json is the one that the extension registers', () => {
  const declared = contributes.customEditors.map((editor) => editor.viewType);
  assert.deepStrictEqual(names.editors, declared);
  const conditions = Object.values(contributes.menus).flat().map((entry) => entry.when || '');
  for (const [, type] of conditions.join(' ').matchAll(/activeCustomEditorId == '([^']+)'/g)) {
    assert(declared.includes(type), type);
  }
  assert.deepStrictEqual(contributes.customEditors[0].selector, [{ filenamePattern: '*.sc' }]);
});

test('the settings of package.json are those that the extension reads', () => {
  assert.deepStrictEqual([...names.settings].sort(), Object.keys(contributes.configuration.properties).sort());
  const opened = [...read('extension.js').matchAll(/`\$\{SECTION\}\.(\w+)`/g)].map((found) => `previewForSolidcraft.${found[1]}`);
  assert(opened.length && opened.every((name) => contributes.configuration.properties[name]), String(opened));
});

test('the default of each setting follows SolidCraft, and each other choice changes the controls', () => {
  const settings = Object.entries(contributes.configuration.properties).map(([name, one]) => [name.split('.').pop(), one]);
  const defaults = Object.fromEntries(settings.map(([name, one]) => [name, one.default]));
  // Two different sets of settings of SolidCraft, so that each choice differs from what one of them says.
  const saved = [
    { nav: 'fusion', nav_button_map: {}, free_orbit: true, zoom_reverse: false, zoom_to_cursor: true, look_at_anim: true,
      wheel_zoom_speed: 1, trackpad_pan: true, middle_double_click: 'home' },
    { nav: 'maya', nav_button_map: {}, free_orbit: false, zoom_reverse: true, zoom_to_cursor: false, look_at_anim: false,
      wheel_zoom_speed: 2, trackpad_pan: true, middle_double_click: 'home' },
  ];
  const resolved = (chosen) => saved.map((prefs) => JSON.stringify(ScControls.resolve({ ...ScControls.readPrefs(''), ...prefs }, chosen)));
  assert.deepStrictEqual(resolved(defaults), resolved({}));
  for (const [name, one] of settings) {
    for (const value of one.enum || []) {
      if (value !== one.default) {
        assert.notDeepStrictEqual(resolved({ [name]: value }), resolved({}), `${name}: ${value}`);
      }
    }
  }
  const speed = contributes.configuration.properties['previewForSolidcraft.zoomSpeed'];
  for (const value of [speed.minimum, speed.maximum]) {
    assert.strictEqual(ScControls.resolve(undefined, { zoomSpeed: value }).wheelZoomSpeed, value);
  }
});

test('the elements that the scripts of the tab ask for are in its HTML', () => {
  for (const name of SCRIPTS) {
    for (const [, id] of read(name).matchAll(/byId\('([\w-]+)'\)/g)) {
      assert(HTML.includes(`id="${id}"`), `${name} asks for ${id}`);
    }
  }
});

test('the README names the version of package.json', () => {
  const versions = [...read('README.md').matchAll(new RegExp(`${manifest.name}-([\\d.]+)\\.vsix`, 'g'))].map((found) => found[1]);
  assert(versions.length);
  assert.deepStrictEqual([...new Set(versions)], [manifest.version]);
});

const python = spawnSync('python3', ['--version']).status === 0;

test('build.py packs everything that the extension loads', { skip: !python && 'python3 is not installed' }, (t) => {
  // The build runs on a copy, so that it leaves no file in the repository.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-preview-build-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  for (const entry of fs.readdirSync(ROOT)) {
    if (!['.git', '.claude', 'tmp', 'node_modules', 'test'].includes(entry) && !entry.endsWith('.vsix')) {
      fs.cpSync(path.join(ROOT, entry), path.join(folder, entry), { recursive: true });
    }
  }
  const built = spawnSync('python3', ['build.py'], { cwd: folder, encoding: 'utf8' });
  assert.strictEqual(built.status, 0, built.stderr);
  const vsix = fs.readFileSync(path.join(folder, `${manifest.name}-${manifest.version}.vsix`));
  const packed = (name) => readEntry(vsix, name);

  // The files that the main file requires, and those that these require, and the scripts of the tab.
  const needed = new Set(['package.json', 'README.md', path.posix.normalize(manifest.main), ...SCRIPTS]);
  for (const name of needed) {
    if (name.endsWith('.js')) {
      for (const [, required] of read(name).matchAll(/require\('(\.\/[\w-]+)(?:\.js)?'\)/g)) {
        needed.add(`${path.posix.normalize(required)}.js`);
      }
    }
  }
  for (const [, picture] of read('README.md').matchAll(/!\[[^\]]*\]\((?!https?:)([^)]+)\)/g)) {
    needed.add(picture);
  }
  assert(needed.has('sczip.js') && needed.has('glb.js') && needed.has('media/screenshot.png'));
  for (const name of needed) {
    const data = packed(`extension/${name}`);
    assert(data, `${name} is not in the package`);
    assert(data.equals(fs.readFileSync(path.join(ROOT, name))), name);
  }
  assert(packed('extension/LICENSE.txt').equals(fs.readFileSync(path.join(ROOT, 'LICENSE'))));
  const list = packed('extension.vsixmanifest').toString();
  assert(list.includes(`Version="${manifest.version}"`) && list.includes(`Id="${manifest.name}"`));
});
