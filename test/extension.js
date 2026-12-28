// Runs extension.js with a stand-in for the `vscode` module. No test can find an installed SolidCraft or start an app:
// the extension only sees the files of the test, and of the programs that it starts only the stand-in for solidcraft-cli
// really runs.
const assert = require('assert');
const test = require('node:test');
const childProcess = require('child_process');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

const EXTENSION = require.resolve('../extension.js');
const DESIGNS = require.resolve('../designs.js');
const ENVIRONMENT = ['SOLIDCRAFT_CLI', 'SOLIDCRAFT_SETTINGS_DIR', 'APPDATA', 'XDG_DATA_HOME', 'LOCALAPPDATA', 'ProgramFiles', 'PATH'];
const VIEWS = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom'];

// The stand-in for solidcraft-cli. The file `mode` next to it sets what it does.
const PROGRAM = `
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const mode = fs.readFileSync(path.join(__dirname, 'mode'), 'utf8');
const script = args[0] === 'run' ? JSON.parse(fs.readFileSync(0, 'utf8')) : null;
const out = script ? script[0].params.path : args[args.indexOf('--out') + 1];
if (mode === 'write' || mode === 'fail') {
  fs.writeFileSync(out, script ? 'model' : 'picture');
}
if (mode === 'fail') {
  console.error('Reading the design\\nThe design is damaged.');
  process.exit(1);
}
if (mode === 'slow') {
  fs.writeFileSync(path.join(__dirname, 'slow-' + process.pid), '');
  setTimeout(() => fs.writeFileSync(out, 'late'), 2000);
}
if (mode === 'wait') {
  setTimeout(() => {}, 8000);
}
`;

/** The parts of the `vscode` module that the extension uses, which keep what the extension did with them. */
function fakeVscode() {
  const made = {
    settings: {}, watchers: [], stateChanges: [], commands: {}, errors: [], external: [], executed: [], configured: [], provider: null,
    opens: true, panels: [], designs: [], serializers: {},
  };
  const listen = (list) => (listener) => list.push(listener);
  made.api = {
    Uri: { file: (fsPath) => ({ fsPath, toString: () => `file:${fsPath}` }) },
    RelativePattern: class {
      constructor(base, pattern) {
        Object.assign(this, { base, pattern });
      }
    },
    ViewColumn: { Active: -1 },
    workspace: {
      findFiles: async () => made.designs.map((file) => ({ ...made.api.Uri.file(file), scheme: 'file' })),
      getConfiguration: () => ({ get: (name) => made.settings[name] }),
      onDidChangeConfiguration: listen(made.configured),
      getWorkspaceFolder: (uri) => (uri.fsPath.includes('elsewhere') ? undefined : {}),
      createFileSystemWatcher: ({ base, pattern }) => {
        const watcher = { folder: base && base.fsPath, pattern, change: [], create: [], remove: [], disposed: false };
        made.watchers.push(watcher);
        return {
          onDidChange: listen(watcher.change),
          onDidCreate: listen(watcher.create),
          onDidDelete: listen(watcher.remove),
          dispose: () => (watcher.disposed = true),
        };
      },
    },
    window: {
      state: { focused: true },
      onDidChangeWindowState: listen(made.stateChanges),
      showErrorMessage: (message) => made.errors.push(message),
      registerCustomEditorProvider: (_type, provider) => (made.provider = provider),
      registerWebviewPanelSerializer: (type, serializer) => (made.serializers[type] = serializer),
      createWebviewPanel: (_type, title) => {
        const panel = { title, messages: [] };
        made.panels.push(panel);
        return {
          onDidDispose: () => {},
          webview: {
            asWebviewUri: (uri) => `webview:${uri.fsPath}`,
            onDidReceiveMessage: (listener) => (panel.tell = listener),
            postMessage: (message) => panel.messages.push(message),
          },
        };
      },
    },
    commands: {
      registerCommand: (name, run) => (made.commands[name] = run),
      executeCommand: (...args) => made.executed.push(args),
    },
    env: {
      openExternal: (uri) => {
        made.external.push(uri.fsPath);
        return made.opens instanceof Error ? Promise.reject(made.opens) : Promise.resolve(made.opens);
      },
    },
  };
  /** Changes a setting, as the user does in VS Code. */
  made.set = (name, value, section = 'previewForSolidcraft') => {
    made.settings[name] = value;
    const full = `${section}.${name}`;
    made.configured.forEach((listener) => listener({ affectsConfiguration: (part) => full === part || full.startsWith(`${part}.`) }));
  };
  return made;
}

/**
 * Loads extension.js anew, as on the system `platform`, with the environment variables `env` and no others of those that
 * it reads. `modules` takes the place of the Node modules of the same names.
 */
function load(t, { platform = process.platform, env = {}, modules }) {
  const before = { platform: Object.getOwnPropertyDescriptor(process, 'platform'), env: {} };
  for (const name of ENVIRONMENT) {
    before.env[name] = process.env[name];
    delete process.env[name];
  }
  Object.assign(process.env, env);
  Object.defineProperty(process, 'platform', { ...before.platform, value: platform });
  t.after(() => {
    Object.defineProperty(process, 'platform', before.platform);
    for (const [name, value] of Object.entries(before.env)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });
  const original = Module._load;
  Module._load = function (request, parent, ...rest) {
    if (parent && parent.filename === DESIGNS && request === 'vscode') {
      return modules.vscode;
    }
    return parent && parent.filename === EXTENSION && modules[request] ? modules[request] : original.call(this, request, parent, ...rest);
  };
  try {
    delete require.cache[EXTENSION];
    delete require.cache[DESIGNS];
    return require(EXTENSION);
  } finally {
    Module._load = original;
  }
}

const notFound = (place) => Object.assign(new Error(`ENOENT: ${place}`), { code: 'ENOENT' });

/** The extension on a system that only exists in memory: `files` and `folders` are all that is there. */
function loadVirtual(t, { platform, env = {}, home }) {
  const files = new Set();
  const folders = new Set();
  const vscode = fakeVscode();
  const stat = (place) => {
    if (!files.has(place) && !folders.has(place)) {
      throw notFound(place);
    }
    return { isFile: () => files.has(place) };
  };
  const started = [];
  const extension = load(t, {
    platform,
    env,
    modules: {
      vscode: vscode.api,
      path: platform === 'win32' ? path.win32 : path.posix,
      os: { homedir: () => home },
      fs: {
        statSync: stat,
        realpathSync: (place) => place,
        existsSync: (place) => files.has(place) || folders.has(place),
        readFileSync: (place) => {
          throw notFound(place);
        },
      },
      child_process: {
        execFile: (program, args) => started.push([program, ...args]),
        spawn: (program, args) => {
          started.push([program, ...args]);
          return { on() {}, unref() {} };
        },
      },
    },
  });
  return { extension, vscode, files, folders, started };
}

const SYSTEMS = {
  win32: {
    home: 'C:\\Users\\ann',
    env: {
      ProgramFiles: 'C:\\Program Files',
      LOCALAPPDATA: 'C:\\Users\\ann\\AppData\\Local',
      PATH: 'C:\\first;;D:\\second tools',
    },
    places: [
      'C:\\Program Files\\SolidCraft\\solidcraft-cli.exe',
      'C:\\Users\\ann\\AppData\\Local\\Programs\\SolidCraft\\solidcraft-cli.exe',
      'C:\\first\\solidcraft-cli.exe',
      'D:\\second tools\\solidcraft-cli.exe',
      'C:\\Users\\ann\\.local\\bin\\solidcraft-cli.exe',
    ],
    settings: 'C:\\Users\\ann\\AppData\\Roaming\\SolidCraft\\data',
  },
  linux: {
    home: '/home/ann',
    env: { PATH: '/first::/second tools' },
    places: ['/first/solidcraft-cli', '/second tools/solidcraft-cli', '/home/ann/.local/bin/solidcraft-cli'],
    settings: '/home/ann/.local/share/solidcraft',
  },
  darwin: {
    home: '/Users/ann',
    env: { PATH: '/first:/second' },
    places: ['/first/solidcraft-cli', '/second/solidcraft-cli', '/Users/ann/.local/bin/solidcraft-cli'],
    settings: '/Users/ann/Library/Application Support/SolidCraft',
  },
};
const MAC_APP = '/Applications/SolidCraft.app/Contents/MacOS/solidcraft-cli';

for (const [platform, system] of Object.entries(SYSTEMS)) {
  test(`${platform}: the command line program is looked for in a fixed order`, (t) => {
    const env = { ...system.env, SOLIDCRAFT_CLI: '/from/environment' };
    const { extension, vscode, files } = loadVirtual(t, { platform, env, home: system.home });
    vscode.settings.programPath = '/from/setting';
    const order = ['/from/setting', '/from/environment', MAC_APP, ...system.places];
    order.forEach((place) => files.add(place));
    for (const place of order) {
      assert.strictEqual(extension.findCli(), place);
      files.delete(place);
    }
    assert.strictEqual(extension.findCli(), null);
  });
}

test('a folder or a Mac app in the setting programPath is passed over', (t) => {
  const { extension, vscode, files, folders } = loadVirtual(t, { platform: 'darwin', home: '/Users/ann' });
  files.add(MAC_APP);
  folders.add('/Applications/SolidCraft.app').add('/opt/solidcraft');
  for (const chosen of ['/Applications/SolidCraft.app', '/opt/solidcraft', '/not/there', '']) {
    vscode.settings.programPath = chosen;
    assert.strictEqual(extension.findCli(), MAC_APP, chosen);
  }
});

test('an empty entry in PATH does not stand for the current folder', (t) => {
  const { extension, files } = loadVirtual(t, { platform: 'linux', env: { PATH: ':' }, home: '/home/ann' });
  files.add('solidcraft-cli');
  assert.strictEqual(extension.findCli(), null);
});

test('the settings of SolidCraft are read from the folder that SolidCraft uses on each system', (t) => {
  const cases = [
    ['win32', {}, `${SYSTEMS.win32.settings}\\app.ron`],
    ['win32', { APPDATA: 'D:\\Roaming' }, 'D:\\Roaming\\SolidCraft\\data\\app.ron'],
    ['win32', { SOLIDCRAFT_SETTINGS_DIR: 'D:\\own' }, 'D:\\own\\app.ron'],
    ['darwin', { XDG_DATA_HOME: '/data' }, `${SYSTEMS.darwin.settings}/app.ron`],
    ['darwin', { SOLIDCRAFT_SETTINGS_DIR: '/own' }, '/own/app.ron'],
    ['linux', {}, `${SYSTEMS.linux.settings}/app.ron`],
    ['linux', { XDG_DATA_HOME: '/data' }, '/data/solidcraft/app.ron'],
    ['linux', { XDG_DATA_HOME: 'relative' }, `${SYSTEMS.linux.settings}/app.ron`],
    ['linux', { SOLIDCRAFT_SETTINGS_DIR: '/own', XDG_DATA_HOME: '/data' }, '/own/app.ron'],
  ];
  for (const [platform, env, expected] of cases) {
    const { extension, vscode } = loadVirtual(t, { platform, env, home: SYSTEMS[platform].home });
    extension.activate({ subscriptions: [], globalStorageUri: { fsPath: '/storage' } });
    const [{ folder, pattern }] = vscode.watchers;
    const paths = platform === 'win32' ? path.win32 : path.posix;
    assert.strictEqual(paths.join(folder, pattern), expected, `${platform} ${JSON.stringify(env)}`);
  }
});

/** A temporary folder, which is removed after the test. */
function temporaryFolder(t) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-preview-test-')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/**
 * The extension with real files in a temporary folder. `install` puts the stand-in for solidcraft-cli there, where the
 * extension finds it, and `mode` sets what it does: `write`, `fail`, `nothing`, `slow` or `wait`.
 */
function setUp(t, { platform } = {}) {
  const folder = temporaryFolder(t);
  const inside = (place) => String(place).startsWith(folder + path.sep);
  const program = path.join(folder, 'bin', 'solidcraft-cli');
  const settingsFile = path.join(folder, 'settings', 'app.ron');
  const cache = path.join(folder, 'storage', 'pictures');
  const vscode = fakeVscode();
  const made = {
    folder, program, settingsFile, cache, vscode, runs: [], started: [], failures: [], direct: new Set(),
    // Faults that a test can set: settings that cannot be read, a file that cannot be renamed, and a program that fails.
    locked: false, renameError: null, openError: null, openOutput: 'Unable to find the application\n',
  };
  let running = 0;
  const extensionFs = {
    ...fs,
    statSync: (place) => {
      if (!inside(place)) {
        throw notFound(place);
      }
      return fs.statSync(place);
    },
    readFileSync: (place, ...rest) => {
      if (made.locked && place === settingsFile) {
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      }
      return fs.readFileSync(place, ...rest);
    },
    renameSync: (from, to) => {
      if (made.renameError) {
        throw made.renameError;
      }
      fs.renameSync(from, to);
    },
  };
  const processes = {
    execFile: (file, args, options, done) => {
      if (made.direct.has(file)) {
        return childProcess.execFile(file, args, options, done);
      }
      if (file === 'taskkill') {
        made.started.push([file, ...args]);
        process.kill(Number(args[1]));
        return null;
      }
      if (!inside(file)) {
        made.started.push([file, ...args]);
        const answer = typeof options === 'function' ? options : done;
        answer(made.openError, '', made.openError ? made.openOutput : '');
        return null;
      }
      made.runs.push(args);
      running++;
      return childProcess.execFile(process.execPath, [file, ...args], options, (...result) => {
        running--;
        done(...result);
      });
    },
    spawn: (file, args) => {
      made.started.push([file, ...args]);
      return { on: (type, listener) => type === 'error' && made.failures.push(listener), unref() {} };
    },
  };
  // Waits for the programs that still run, so that none writes in the folder after it is removed.
  made.idle = () => until(() => running === 0);
  t.after(made.idle);
  made.extension = load(t, {
    platform,
    env: { SOLIDCRAFT_SETTINGS_DIR: path.dirname(settingsFile), PATH: path.dirname(program) },
    modules: { vscode: vscode.api, fs: extensionFs, os: { homedir: () => path.join(folder, 'home') }, child_process: processes },
  });
  made.mode = (mode) => fs.writeFileSync(path.join(path.dirname(program), 'mode'), mode);
  made.install = (mode = 'write') => {
    fs.mkdirSync(path.dirname(program), { recursive: true });
    fs.writeFileSync(program, PROGRAM, { mode: 0o755 });
    made.mode(mode);
  };
  made.uninstall = () => fs.rmSync(program);
  made.design = (name, content = 'a design') => {
    const file = path.join(folder, name);
    fs.writeFileSync(file, content);
    return file;
  };
  made.kept = () => (fs.existsSync(cache) ? fs.readdirSync(cache).sort() : []);
  made.exports = () => made.runs.filter((args) => args[0] === 'run').length;
  made.activate = () => {
    made.extension.activate({ subscriptions: [], globalStorageUri: { fsPath: path.dirname(cache) } });
    return vscode.provider;
  };
  return made;
}

/** Waits until `check` gives a value that is true, and returns it. */
async function until(check) {
  const end = Date.now() + 5000;
  for (;;) {
    const value = check();
    if (value) {
      return value;
    }
    assert(Date.now() < end, `waited too long for ${check}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('a 3D model is exported once and then kept', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const model = await made.extension.exportedModel(file, made.cache);
  assert.strictEqual(fs.readFileSync(model, 'utf8'), 'model');
  assert.strictEqual(await made.extension.exportedModel(file, made.cache), model);
  assert.deepStrictEqual(made.runs, [['run', '-', '--in', file, '--quiet', '--allow-errors']]);
  assert.deepStrictEqual(made.kept(), [path.basename(model)], 'the file with the temporary name is gone');
});

test('a changed design gets a new model, and the models of its older versions are removed', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const other = await made.extension.exportedModel(made.design('other.sc'), made.cache);
  const first = await made.extension.exportedModel(file, made.cache);
  // Files of exports that another window is running, and of one that stopped long ago.
  const running = first.replace('.glb', '.123-abc.part.glb');
  const stale = first.replace('.glb', '.456-def.part.glb');
  fs.writeFileSync(running, '');
  fs.writeFileSync(stale, '');
  const longAgo = new Date(Date.now() - 21 * 60000);
  fs.utimesSync(stale, longAgo, longAgo);

  made.design('part.sc', 'a design that was changed');
  const second = await made.extension.exportedModel(file, made.cache);
  assert.notStrictEqual(second, first);
  assert.deepStrictEqual(made.kept(), [other, second, running].map((name) => path.basename(name)).sort());
});

test('a changed design gets a new picture, and the pictures of its older versions are removed', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const other = made.design('other.sc');
  await made.extension.drawnPicture(other, 'iso', made.cache);
  await made.extension.drawnPicture(file, 'iso', made.cache);
  await made.extension.drawnPicture(file, 'top', made.cache);
  assert.strictEqual(made.kept().length, 3, 'the views of one version are kept together');
  made.design('part.sc', 'a design that was changed');
  await made.extension.drawnPicture(file, 'iso', made.cache);
  const names = [other, file].map((one) => path.basename(made.extension.keptName(one, 'iso', made.cache)));
  assert.deepStrictEqual(made.kept(), names.sort());
});

test('a new picture does not stop a picture or a model that another tab waits for', async (t) => {
  const made = setUp(t, { platform: 'linux' });
  made.install('slow');
  const file = made.design('part.sc');
  const stopped = [];
  const waiting = [made.extension.drawnPicture(file, 'iso', made.cache), made.extension.exportedModel(file, made.cache)]
    .map((one) => one.catch(() => stopped.push(one)));
  await until(() => fs.readdirSync(path.dirname(made.program)).filter((name) => name.startsWith('slow-')).length === 2);
  made.design('part.sc', 'a design that was changed');
  made.mode('write');
  await made.extension.drawnPicture(file, 'iso', made.cache);
  assert.strictEqual(stopped.length, 0);
  // Exporting the new version does stop the export of the older one.
  await made.extension.exportedModel(file, made.cache);
  await waiting[1];
  assert.strictEqual(stopped.length, 1);
  await waiting[0];
  assert.strictEqual(stopped.length, 1, 'the older picture was drawn to the end');
});

test('without SolidCraft, a changed programPath does not remove what is kept', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  await made.extension.drawnPicture(file, 'iso', made.cache);
  await made.extension.exportedModel(file, made.cache);
  const kept = made.kept();
  made.uninstall();
  made.vscode.settings.programPath = path.join(made.folder, 'wrong');
  await assert.rejects(made.extension.drawnPicture(file, 'iso', made.cache), /not found/);
  await assert.rejects(made.extension.exportedModel(file, made.cache), /not found/);
  assert.deepStrictEqual(made.kept(), kept);
});

test('kept files that were not used for a month are removed at the start, but not without SolidCraft', async (t) => {
  const made = setUp(t);
  made.install();
  const [used, unused] = [made.design('used.sc'), made.design('unused.sc')];
  const [model, old] = [await made.extension.exportedModel(used, made.cache), await made.extension.exportedModel(unused, made.cache)];
  const picture = path.join(made.cache, 'picture-of-an-older-version-of-the-extension.png');
  fs.writeFileSync(picture, 'picture');
  const age = (name, days) => {
    const time = new Date(Date.now() - days * 24 * 3600000);
    fs.utimesSync(name, time, time);
  };
  [model, old, picture].forEach((name) => age(name, 31));
  await made.extension.exportedModel(used, made.cache);
  assert.strictEqual(made.exports(), 2, 'the kept model is used');

  made.uninstall();
  made.activate();
  assert.strictEqual(made.kept().length, 3);
  made.install();
  made.activate();
  assert.deepStrictEqual(made.kept(), [path.basename(model)]);
  age(model, 29);
  made.activate();
  assert.deepStrictEqual(made.kept(), [path.basename(model)]);
});

test('a design saved again with the same size gets a new model', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const first = await made.extension.exportedModel(file, made.cache);
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(file, later, later);
  assert.notStrictEqual(await made.extension.exportedModel(file, made.cache), first);
});

test('another programPath makes its own model and picture', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const picture = () => made.extension.keptName(file, 'iso', made.cache);
  const [model, name] = [await made.extension.exportedModel(file, made.cache), picture()];
  made.vscode.settings.programPath = made.program;
  assert.notStrictEqual(await made.extension.exportedModel(file, made.cache), model);
  assert.notStrictEqual(picture(), name);
  assert.strictEqual(made.exports(), 2);
});

test('two requests at the same time share one export', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const [first, second] = await Promise.all([0, 1].map(() => made.extension.exportedModel(file, made.cache)));
  assert.strictEqual(first, second);
  assert.strictEqual(made.exports(), 1);
});

test('the export of an older version is stopped when the design has changed', async (t) => {
  const made = setUp(t);
  made.install('wait');
  const file = made.design('part.sc');
  const old = assert.rejects(made.extension.exportedModel(file, made.cache), /could not export the 3D model/);
  made.design('part.sc', 'a design that was changed');
  const started = Date.now();
  made.mode('write');
  const model = await made.extension.exportedModel(file, made.cache);
  await old;
  assert(Date.now() - started < 4000, 'the first program did not run to its end');
  assert.deepStrictEqual(made.kept(), [path.basename(model)]);
});

test('an export that fails gives the last line of the program, leaves no file and can be tried again', async (t) => {
  const made = setUp(t);
  made.install('fail');
  const file = made.design('part.sc');
  await assert.rejects(made.extension.exportedModel(file, made.cache), {
    message: 'SolidCraft could not export the 3D model: The design is damaged.',
  });
  assert.deepStrictEqual(made.kept(), []);
  made.mode('write');
  await made.extension.exportedModel(file, made.cache);
});

test('a program that ends well without writing a file has failed', async (t) => {
  const made = setUp(t);
  made.install('nothing');
  const file = made.design('part.sc');
  await assert.rejects(made.extension.exportedModel(file, made.cache), /could not export the 3D model/);
  await assert.rejects(made.extension.drawnPicture(file, 'top', made.cache), /could not draw the picture/);
  assert.deepStrictEqual(made.kept(), []);
});

test('an export that takes too long is stopped', async (t) => {
  const made = setUp(t);
  made.install('wait');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = assert.rejects(made.extension.exportedModel(made.design('part.sc'), made.cache), /not ready after 20 minutes/);
  t.mock.timers.tick(20 * 60000);
  await late;
});

// Fault: execFile throws at once for a file that is executable but is not a program. make() then keeps the failed export
// in its list, so every later request gets the same error. Its timer also calls stop() without a program.
test('an export can be tried again after a program that cannot be started is replaced', {
  skip: process.platform === 'win32' && 'Windows starts programs in another way',
}, async (t) => {
  const made = setUp(t);
  made.install();
  fs.writeFileSync(made.program, 'not a program\n');
  made.direct.add(made.program);
  const file = made.design('part.sc');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await assert.rejects(made.extension.exportedModel(file, made.cache), /^Error: SolidCraft could not export the 3D model: .*ENOEXEC/);
  t.mock.timers.tick(21 * 60000);
  made.direct.clear();
  made.install();
  await made.extension.exportedModel(file, made.cache);
});

test('forget() removes the pictures and the model of a design', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const other = await made.extension.exportedModel(made.design('other.sc'), made.cache);
  await made.extension.exportedModel(file, made.cache);
  await made.extension.drawOtherViews(file, 'iso', made.cache);
  await made.extension.drawnPicture(file, 'iso', made.cache);
  assert.strictEqual(made.kept().length, VIEWS.length + 2);
  made.extension.forget(file, made.cache);
  assert.deepStrictEqual(made.kept(), [path.basename(other)]);
});

/** A zip archive with one stored entry, which is what the extension reads the small picture from. */
function zip(name, data) {
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50, 0);
  directory.writeUInt32LE(data.length, 20);
  directory.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), Buffer.from(data), directory, Buffer.from(name), end]);
}

/** Opens a preview of `file`. The tab keeps the messages that it gets. */
function openPreview(made, provider, file, { active = false } = {}) {
  const tab = { messages: [], disposed: [] };
  tab.panel = {
    active,
    onDidDispose: (listener) => tab.disposed.push(listener),
    onDidChangeViewState: (listener) => (tab.stateChanged = listener),
    webview: {
      cspSource: 'source',
      asWebviewUri: (uri) => `webview:${uri.fsPath}`,
      onDidReceiveMessage: (listener) => (tab.tell = listener),
      postMessage: (message) => tab.messages.push(message),
    },
  };
  provider.resolveCustomEditor(provider.openCustomDocument(made.vscode.api.Uri.file(file)), tab.panel);
  tab.watcher = made.vscode.watchers.at(-1);
  /** Tells the extension that the file `saved` in the folder of the design changed. */
  tab.save = (saved = file) => tab.watcher.change.forEach((listener) => listener(made.vscode.api.Uri.file(saved)));
  tab.all = (name) => tab.messages.filter((message) => message[name] !== undefined).map((message) => message[name]);
  /** Forgets the messages so far, so that next() only sees new ones. */
  tab.clear = () => (tab.messages.length = 0);
  tab.next = (name) => until(() => tab.messages.find((message) => message[name] !== undefined));
  return tab;
}

test('a preview shows the stored picture, then the drawn picture and the 3D model', async (t) => {
  const made = setUp(t);
  made.install();
  const provider = made.activate();
  const tab = openPreview(made, provider, made.design('<b>.sc', zip('cache/thumbnail.png', 'small')));
  assert(tab.panel.webview.html.includes('&lt;b&gt;.sc') && !tab.panel.webview.html.includes('<b>.sc'));
  tab.tell({ ready: true });
  const { model } = await until(() => tab.messages.find((message) => message.model));
  assert.match(model, /^webview:.*\.glb\?\d+$/);
  await until(() => tab.all('picture').length === 2);
  assert.deepStrictEqual(tab.all('picture'), ['small', 'picture'].map((text) => `data:image/png;base64,${btoa(text)}`));
  assert.deepStrictEqual(tab.all('missing'), [false, false]);
  assert(tab.messages[0].controls);
});

test('without SolidCraft and without a kept model, the tab tells that it is missing and shows no error', async (t) => {
  const made = setUp(t);
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ ready: true });
  await tab.next('missing');
  assert.deepStrictEqual(tab.all('missing'), [true]);
  assert.deepStrictEqual(tab.all('note').filter(Boolean), []);
  assert.strictEqual(tab.messages.find((message) => message.missing).loading, false);
});

test('a preview knows whether the user works in it, for the 3D mouse', (t) => {
  const made = setUp(t);
  const tab = openPreview(made, made.activate(), made.design('part.sc'), { active: true });
  tab.tell({ ready: true });
  tab.panel.active = false;
  tab.stateChanged();
  tab.panel.active = true;
  tab.stateChanged();
  made.vscode.api.window.state.focused = false;
  made.vscode.stateChanges.forEach((listener) => listener());
  assert.deepStrictEqual(tab.all('active'), [true, false, true, false]);
});

test('Refresh exports the design again', async (t) => {
  const made = setUp(t);
  made.install();
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ ready: true });
  await tab.next('model');
  await made.idle();
  tab.clear();
  tab.tell({ again: true });
  await tab.next('model');
  assert.strictEqual(made.exports(), 2);
});

test('Refresh without SolidCraft keeps the kept model', async (t) => {
  const made = setUp(t);
  made.install();
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ ready: true });
  await tab.next('model');
  await made.idle();
  made.uninstall();
  const kept = made.kept();
  tab.clear();
  tab.tell({ again: true });
  const { model } = await tab.next('model');
  assert.match(model, /\.glb\?/);
  assert.deepStrictEqual(made.kept(), kept);
  assert.deepStrictEqual(tab.all('note').filter(Boolean), []);
});

test('the tab is told when SolidCraft is found again', async (t) => {
  const made = setUp(t);
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ ready: true });
  await tab.next('missing');
  made.install();
  tab.clear();
  made.vscode.set('programPath', made.program);
  await tab.next('model');
  assert.strictEqual(tab.all('missing')[0], false, 'before the export is ready');
});

test('a design that SolidCraft saves is loaded again', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const tab = openPreview(made, made.activate(), file);
  tab.tell({ ready: true });
  await tab.next('model');
  await made.idle();
  assert.deepStrictEqual([tab.watcher.folder, tab.watcher.pattern], [made.folder, '*']);
  made.design('part.sc', 'a design that was changed');
  tab.clear();
  tab.save();
  await tab.next('model');
  assert.strictEqual(made.exports(), 2);
});

test('only the design itself is loaded again, also with brackets in its name', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part [v2].sc');
  const tab = openPreview(made, made.activate(), file);
  tab.tell({ ready: true });
  await tab.next('model');
  await made.idle();
  made.design('part [v2].sc', 'a design that was changed');
  tab.clear();
  tab.save(made.design('part v.sc'));
  assert.deepStrictEqual(tab.messages, []);
  tab.save();
  await tab.next('model');
  assert.strictEqual(made.exports(), 2);
});

test('the stopped export of an older version does not reach the tab', async (t) => {
  const made = setUp(t);
  made.install('wait');
  const file = made.design('part.sc');
  const tab = openPreview(made, made.activate(), file);
  tab.tell({ ready: true });
  await until(() => made.exports() === 1);
  made.design('part.sc', 'a design that was changed');
  made.mode('write');
  tab.save();
  await tab.next('model');
  await made.idle();
  assert.deepStrictEqual(tab.messages.filter((message) => message.model === null), []);
  assert.deepStrictEqual(tab.all('note').filter(Boolean), []);
});

test('a design that cannot be exported keeps the picture, with the reason, and draws the other views', async (t) => {
  const made = setUp(t);
  made.install('fail');
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ ready: true });
  const message = await until(() => tab.messages.find((one) => one.model === null));
  assert.deepStrictEqual(message, {
    model: null, loading: false, missing: false, note: 'SolidCraft could not export the 3D model: The design is damaged.',
  });
  await made.idle();
});

test('the tab gets the picture of the view that is chosen while there is no 3D model', async (t) => {
  const made = setUp(t);
  made.install();
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ view: 'top', still: true });
  await tab.next('picture');
  tab.tell({ view: 'no such view', still: true });
  await made.idle();
  assert.deepStrictEqual(made.runs.map((args) => args[args.indexOf('--view') + 1]), ['top']);
});

test('a picture of a view that was left before it was drawn is not sent', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  await made.extension.drawnPicture(file, 'front', made.cache);
  const tab = openPreview(made, made.activate(), file);
  // The top view has to be drawn, and the kept front view is there first.
  tab.tell({ view: 'top', still: true });
  tab.tell({ view: 'front', still: true });
  await made.idle();
  await until(() => made.kept().length === 2);
  assert.strictEqual(tab.all('picture').length, 1);
});

test('a model that the tab cannot draw leaves the picture, with the reason', async (t) => {
  const made = setUp(t);
  made.install();
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.tell({ failed: 'The design has no bodies to show in 3D.' });
  assert.strictEqual(tab.all('note')[0], 'The design has no bodies to show in 3D.');
  await until(() => made.runs.length === VIEWS.length);
});

test('the link in the tab opens the setting programPath', (t) => {
  const made = setUp(t);
  openPreview(made, made.activate(), made.design('part.sc')).tell({ settings: true });
  assert.deepStrictEqual(made.vscode.executed.at(-1), ['workbench.action.openSettings', 'previewForSolidcraft.programPath']);
});

test('the refresh command reaches only the preview that has the focus', async (t) => {
  const made = setUp(t);
  const provider = made.activate();
  const [first, second] = [false, true].map((active) => openPreview(made, provider, made.design(`${active}.sc`), { active }));
  made.vscode.commands['scPreview.refresh']();
  await second.next('missing');
  assert.deepStrictEqual(first.messages, []);
});

test('a changed setting sends the new controls to the open previews', (t) => {
  const made = setUp(t);
  const provider = made.activate();
  const tab = openPreview(made, provider, made.design('part.sc'));
  made.vscode.set('zoomSpeed', 2);
  assert.strictEqual(tab.all('controls')[0].wheelZoomSpeed, 2);
  tab.clear();
  made.vscode.set('fontSize', 20, 'editor');
  made.vscode.set('zoomSpeed', 2);
  assert.deepStrictEqual(tab.messages, [], 'nothing is sent when the controls stay the same');
});

test('a closed preview gets nothing more', (t) => {
  const made = setUp(t);
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  tab.disposed.forEach((listener) => listener());
  made.vscode.set('zoomSpeed', 2);
  assert.deepStrictEqual(tab.messages, []);
  assert(tab.watcher.disposed);
});

const prefs = (values) => `{"solidcraft.prefs": ${JSON.stringify(JSON.stringify({ preferences: values }))}}`;

test('settings of SolidCraft that cannot be read for a moment do not reset the controls', async (t) => {
  const made = setUp(t);
  fs.mkdirSync(path.dirname(made.settingsFile));
  fs.writeFileSync(made.settingsFile, prefs({ wheel_zoom_speed: 3 }));
  const tab = openPreview(made, made.activate(), made.design('part.sc'));
  const [watcher] = made.vscode.watchers;
  made.locked = true;
  watcher.change.forEach((listener) => listener());
  assert.deepStrictEqual(tab.messages, []);
  fs.writeFileSync(made.settingsFile, prefs({ wheel_zoom_speed: 4 }));
  made.locked = false;
  const { controls } = await tab.next('controls');
  assert.strictEqual(controls.wheelZoomSpeed, 4);
  assert.strictEqual(tab.all('controls').length, 1);

  // Without the file, the controls are those of a SolidCraft that has not saved any.
  fs.rmSync(made.settingsFile);
  tab.clear();
  watcher.remove.forEach((listener) => listener());
  assert.strictEqual(tab.all('controls')[0].wheelZoomSpeed, 1);
});

/** Runs "Open in SolidCraft" as the explorer does, with the file under the mouse and the selected files. */
function openInSolidCraft(made, under, selected) {
  const uri = (file) => made.vscode.api.Uri.file(file);
  made.vscode.commands['scPreview.open'](uri(under), selected && selected.map(uri));
}

/** A Mac app in the temporary folder, chosen in the setting programPath. */
function installMacApp(made) {
  const app = path.join(made.folder, 'SolidCraft.app');
  made.vscode.settings.programPath = path.join(app, 'Contents', 'MacOS', 'solidcraft-cli');
  fs.mkdirSync(path.dirname(made.vscode.settings.programPath), { recursive: true });
  fs.writeFileSync(made.vscode.settings.programPath, '');
  return app;
}

test('Mac: "Open in SolidCraft" opens all selected designs in the app, and no other files', (t) => {
  const made = setUp(t, { platform: 'darwin' });
  made.activate();
  const app = installMacApp(made);
  openInSolidCraft(made, '/a.sc', ['/a.sc', '/notes.txt', '/b.sc', '/folder.sc.bak']);
  openInSolidCraft(made, '/c.sc', []);
  openInSolidCraft(made, '/d.sc');
  openInSolidCraft(made, '/notes.txt');
  assert.deepStrictEqual(made.started, ['/a.sc', '/b.sc', '/c.sc', '/d.sc'].map((file) => ['/usr/bin/open', '-a', app, file]));
});

test('Mac: a program outside an app bundle opens the app by its name, and a failure is told', (t) => {
  const made = setUp(t, { platform: 'darwin' });
  made.install();
  made.activate();
  made.openError = new Error('exit code 1');
  openInSolidCraft(made, '/a.sc');
  assert.deepStrictEqual(made.started, [['/usr/bin/open', '-a', 'SolidCraft', '/a.sc']]);
  assert.deepStrictEqual(made.vscode.errors, ['Could not open the design in SolidCraft: Unable to find the application']);
});

test('Linux: the app next to the program is started, also through a link to the program', {
  skip: process.platform === 'win32' && 'a link needs special rights on Windows',
}, (t) => {
  const made = setUp(t, { platform: 'linux' });
  made.activate();
  const home = path.join(made.folder, 'SolidCraft');
  fs.mkdirSync(home);
  fs.mkdirSync(path.dirname(made.program));
  fs.writeFileSync(path.join(home, 'solidcraft-cli'), '');
  fs.writeFileSync(path.join(home, 'solidcraft'), '');
  fs.symlinkSync(path.join(home, 'solidcraft-cli'), made.program);
  openInSolidCraft(made, '/a.sc');
  assert.deepStrictEqual(made.started, [[path.join(home, 'solidcraft'), '/a.sc']]);
});

test('Windows: the app next to the program is started', (t) => {
  const { extension, vscode, files, started } = loadVirtual(t, { platform: 'win32', env: SYSTEMS.win32.env, home: SYSTEMS.win32.home });
  files.add('C:\\Program Files\\SolidCraft\\solidcraft-cli.exe').add('C:\\Program Files\\SolidCraft\\solidcraft.exe');
  extension.activate({ subscriptions: [], globalStorageUri: { fsPath: 'C:\\storage' } });
  vscode.commands['scPreview.open']({ fsPath: 'C:\\designs\\a.sc' });
  assert.deepStrictEqual(started, [['C:\\Program Files\\SolidCraft\\solidcraft.exe', 'C:\\designs\\a.sc']]);
});

test('Mac: "Open in SolidCraft" opens the design of a tile in the overview', (t) => {
  const made = setUp(t, { platform: 'darwin' });
  made.activate();
  const app = installMacApp(made);
  made.vscode.commands['scPreview.open']({ webviewSection: 'design', file: '/a.sc', webview: 'scPreview.designs' });
  assert.deepStrictEqual(made.started, [['/usr/bin/open', '-a', app, '/a.sc']]);
});

test('the overview shows a folder of the explorer, and else the whole workspace', (t) => {
  const made = setUp(t);
  made.activate();
  assert.deepStrictEqual(made.vscode.executed, [['setContext', 'scPreview.hasDesigns', true]]);
  const show = made.vscode.commands['scPreview.designs'];
  show(made.vscode.api.Uri.file(path.join(made.folder, 'cad')));
  show(made.vscode.api.Uri.file(path.join(made.folder, 'cad', 'part.sc')));
  show(made.vscode.api.Uri.file(path.join(made.folder, 'elsewhere', 'part.sc')));
  assert.deepStrictEqual(made.vscode.panels.map((panel) => panel.title), ['Designs in cad', 'SolidCraft Designs', 'Designs in elsewhere']);
});

test('the overview uses the stored picture, else a drawn one, and none without SolidCraft', async (t) => {
  const made = setUp(t);
  made.activate();
  const [plain, second] = [made.design('plain.sc'), made.design('second.sc')];
  const stored = made.design('stored.sc', zip('cache/thumbnail.png', Buffer.from('stored')));
  made.vscode.designs = [plain, second, stored];
  made.vscode.commands['scPreview.designs']();
  const [panel] = made.vscode.panels;
  await panel.tell({ ready: true });
  await until(() => panel.messages.length === 1);
  const picture = async (file) => {
    await panel.tell({ need: file });
    const { picture: data } = panel.messages.pop();
    return data && Buffer.from(data.split(',')[1], 'base64').toString();
  };
  assert.deepStrictEqual([await picture(stored), await picture(plain)], ['stored', null]);
  made.install();
  assert.deepStrictEqual(await Promise.all([picture(plain), picture(second)]), ['picture', 'picture']);
});

test('without the app, the program that is set for .sc files opens the design', async (t) => {
  const made = setUp(t, { platform: 'linux' });
  made.activate();
  openInSolidCraft(made, '/a.sc');
  made.vscode.opens = false;
  openInSolidCraft(made, '/b.sc');
  await until(() => made.vscode.errors.length);
  assert.deepStrictEqual(made.vscode.external, ['/a.sc', '/b.sc']);
  assert.deepStrictEqual(made.vscode.errors, ['Could not open the design in SolidCraft: no program is set for .sc files.']);
  assert.deepStrictEqual(made.started, []);
});

test('a program that cannot open the design is told, also without output, for each way of starting one', async (t) => {
  const mac = setUp(t, { platform: 'darwin' });
  mac.activate();
  [mac.openError, mac.openOutput] = [new Error('spawn /usr/bin/open failed'), ''];
  openInSolidCraft(mac, '/a.sc');
  assert.deepStrictEqual(mac.vscode.errors, ['Could not open the design in SolidCraft: spawn /usr/bin/open failed']);

  const other = setUp(t, { platform: 'linux' });
  other.activate();
  other.vscode.opens = new Error('no handler');
  openInSolidCraft(other, '/a.sc');
  await until(() => other.vscode.errors.length);
  assert.deepStrictEqual(other.vscode.errors, ['Could not open the design in SolidCraft: no handler']);
});

test('Linux: an app that fails to start is told', (t) => {
  const made = setUp(t, { platform: 'linux' });
  made.install();
  made.activate();
  // Without the app beside the program, the design goes to the program that is set for .sc files.
  openInSolidCraft(made, '/a.sc');
  assert.deepStrictEqual(made.vscode.external, ['/a.sc']);
  const app = path.join(path.dirname(made.program), 'solidcraft');
  fs.writeFileSync(app, '');
  openInSolidCraft(made, '/a.sc');
  assert.deepStrictEqual(made.started, [[app, '/a.sc']]);
  made.failures.forEach((listener) => listener(new Error('permission denied')));
  assert.deepStrictEqual(made.vscode.errors, ['Could not open the design in SolidCraft: permission denied']);
});

test('the button in the tab opens the design of that tab', (t) => {
  const made = setUp(t, { platform: 'darwin' });
  const file = made.design('part.sc');
  openPreview(made, made.activate(), file).tell({ open: true });
  assert.deepStrictEqual(made.started, [['/usr/bin/open', '-a', 'SolidCraft', file]]);
});

test('Windows: a stopped export is stopped together with the programs that it started', async (t) => {
  const made = setUp(t, { platform: 'win32' });
  made.install('wait');
  made.vscode.settings.programPath = made.program;
  const file = made.design('part.sc');
  const old = assert.rejects(made.extension.exportedModel(file, made.cache), /could not export/);
  made.design('part.sc', 'a design that was changed');
  made.mode('write');
  await made.extension.exportedModel(file, made.cache);
  await old;
  const [[program, ...args]] = made.started;
  assert.deepStrictEqual([program, args[0], args.slice(2)], ['taskkill', '/pid', ['/T', '/F']]);
});

test('a finished file that cannot get its name fails the export', async (t) => {
  const made = setUp(t);
  made.install();
  made.renameError = new Error('the file is in use');
  await assert.rejects(made.extension.exportedModel(made.design('part.sc'), made.cache), made.renameError);
});

test('Refresh of a design that was removed tells the reason', async (t) => {
  const made = setUp(t);
  made.install();
  const file = made.design('part.sc');
  const tab = openPreview(made, made.activate(), file);
  fs.rmSync(file);
  tab.tell({ again: true });
  const message = await until(() => tab.messages.find((one) => one.model === null));
  assert.match(message.note, /ENOENT/);
  assert.deepStrictEqual(made.runs.filter((args) => args[0] === 'run'), []);
  await made.idle();
});
