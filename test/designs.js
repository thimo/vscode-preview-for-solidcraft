// Runs designs.js, the side of the overview that finds the designs, with a stand-in for the `vscode` module.
const assert = require('assert');
const test = require('node:test');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');

const made = { panels: [], watchers: [], executed: [], found: [], patterns: [] };
made.panel = (type, title) => vscode.window.createWebviewPanel(type, title);
const listen = (list) => (listener) => list.push(listener);
const vscode = {
  Uri: { file: (fsPath) => ({ fsPath, scheme: 'file', toString: () => `file:${fsPath}` }) },
  ViewColumn: { Active: -1 },
  RelativePattern: class {
    constructor(base, pattern) {
      Object.assign(this, { base, pattern });
    }
  },
  commands: { executeCommand: (...args) => made.executed.push(args.map((one) => (one.fsPath ? String(one) : one))) },
  workspace: {
    findFiles: async (pattern) => {
      made.patterns.push(pattern);
      return made.found.map(vscode.Uri.file);
    },
    createFileSystemWatcher: () => {
      const watcher = { create: [], remove: [], change: [], disposed: false };
      made.watchers.push(watcher);
      return {
        onDidCreate: listen(watcher.create), onDidDelete: listen(watcher.remove), onDidChange: listen(watcher.change),
        dispose: () => (watcher.disposed = true),
      };
    },
  },
  window: {
    createWebviewPanel: (type, title) => {
      const panel = { type, title, sent: [], reveals: 0, closers: [] };
      made.panels.push(panel);
      return Object.assign(panel, {
        reveal: () => panel.reveals++,
        dispose: () => (panel.disposed = true),
        onDidDispose: listen(panel.closers),
        webview: {
          asWebviewUri: (uri) => `webview:${uri.fsPath}`,
          postMessage: (message) => panel.sent.push(message),
          onDidReceiveMessage: (listener) => (panel.tell = listener),
        },
      });
    },
  },
};
const original = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? vscode : original.call(this, request, ...rest);
};
const { DesignOverview, grouped, withoutIgnored } = require('../designs.js');
Module._load = original;

const at = (...names) => path.join(path.sep, ...names);
/** The groups as text: per group its path, and per design its title and its folder. */
const outline = (files) =>
  grouped(files).groups.map(({ path: place, designs }) => [place, ...designs.map(({ title, folder }) => (folder ? `${title} (${folder})` : title))]);

async function until(check) {
  for (let n = 0; n < 200; n++) {
    if (check()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail('this did not happen');
}

test('the designs are grouped by the folders below the one that they share', () => {
  assert.deepStrictEqual(outline([
    at('cad', 'projects', 'home', 'tray', 'tray.sc'),
    at('cad', 'projects', 'energica', 'cap', 'cap-r10.sc'),
    at('cad', 'projects', 'energica', 'cap', 'cap-r2.sc'),
    at('cad', 'projects', 'energica', 'cap', 'fit-r1.sc'),
    at('cad', 'projects', 'energica', 'Adapter', 'adapter-housing.sc'),
    at('cad', 'projects', 'home', 'bench', 'bench.sc'),
  ]), [
    ['projects/energica', 'adapter-housing', 'cap-r2', 'cap-r10', 'fit-r1 (cap)'],
    ['projects/home', 'bench', 'tray'],
  ]);
});

test('a folder with one design gets no heading of its own', () => {
  assert.deepStrictEqual(outline([
    at('cad', 'energica', 'cap', 'cap.sc'), at('cad', 'energica', 'clip', 'deutsch.sc'), at('cad', 'energica', 'loose.sc'),
    at('cad', 'energica', 'covers', 'left.sc'), at('cad', 'energica', 'covers', 'right.sc'),
  ]), [
    ['energica', 'cap', 'deutsch (clip)', 'loose'],
    ['energica/covers', 'left', 'right'],
  ]);
});

test('the tree has the folders with more than one design, and only a folder with a deeper tree is split', () => {
  const files = [
    at('work', 'customers', 'motors', 'cart', 'cart-r1.sc'), at('work', 'customers', 'motors', 'cart', 'cart-r2.sc'),
    at('work', 'customers', 'motors', 'wall', 'wall.sc'), at('work', 'customers', 'bikes', 'a.sc'),
    at('work', 'customers', 'bikes', 'b.sc'), at('work', 'tools', 'grid', 'c.sc'), at('work', 'tools', 'grid', 'd.sc'),
    at('work', 'tools', 'one', 'deep', 'e.sc'),
  ];
  assert.deepStrictEqual(grouped(files).folders.map((one) => [one.level, one.name, one.path, one.count]), [
    [0, 'work', 'work', 8],
    [1, 'customers', 'work/customers', 5],
    [2, 'bikes', 'work/customers/bikes', 2],
    [2, 'motors', 'work/customers/motors', 3],
    [3, 'cart', 'work/customers/motors/cart', 2],
    [1, 'tools', 'work/tools', 3],
    [2, 'grid', 'work/tools/grid', 2],
  ]);
  assert.deepStrictEqual(grouped(files).folders.slice(0, 2).map((one) => one.place), [at('work'), at('work', 'customers')]);
  assert.deepStrictEqual(outline(files), [
    ['work/customers/bikes', 'a', 'b'],
    ['work/customers/motors', 'cart-r1', 'cart-r2', 'wall'],
    ['work/tools', 'c (grid)', 'd (grid)', 'e (one/deep)'],
  ]);
  assert.strictEqual(grouped(files).groups[2].designs[2].path, 'work/tools/one/deep');
});

test('the tree starts at the folder of the workspace, also when all designs are deeper', () => {
  const files = [at('cad', 'projects', 'home', 'a.sc'), at('cad', 'projects', 'home', 'b.sc'), at('cad', 'projects', 'c.sc')];
  const tree = (...args) => grouped(...args).folders.map((one) => [one.path, one.count]);
  assert.deepStrictEqual(tree(files, [at('cad')]), [['cad', 3], ['cad/projects', 3], ['cad/projects/home', 2]]);
  assert.deepStrictEqual(grouped(files, [at('cad')]).groups.map((one) => one.path), ['cad/projects', 'cad/projects/home']);
  // Another design outside `projects` does not change the folder itself.
  assert.deepStrictEqual(tree([...files, at('cad', 'd.sc')], [at('cad')]), [['cad', 4], ['cad/projects', 3], ['cad/projects/home', 2]]);
  assert.strictEqual(grouped(files, [at('cad')]).folders[1].place, at('cad', 'projects'));
  // Two folders in one workspace share the folder above them.
  assert.deepStrictEqual(tree(files, [at('cad', 'projects'), at('cad', 'other')])[0], ['cad', 3]);
});

test('one design, designs in one folder and no designs give one group or none', () => {
  assert.deepStrictEqual(outline([at('cad', 'part.sc')]), [['cad', 'part']]);
  assert.deepStrictEqual(outline([at('cad', 'b.sc'), at('cad', 'a.sc')]), [['cad', 'a', 'b']]);
  assert.deepStrictEqual(outline([]), []);
});

const git = spawnSync('git', ['--version']).status === 0;

/** A temporary folder with a git repository `repo` that ignores `tmp`, and with a design outside it. */
function repository(t) {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-preview-designs-')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const files = [['repo', 'part é.sc'], ['repo', 'tmp', 'try.sc'], ['repo', 'tmp', 'deep', 'try.sc'], ['outside.sc']]
    .map((names) => path.join(folder, ...names));
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'design');
  }
  execFileSync('git', ['init', '-q', path.join(folder, 'repo')]);
  fs.writeFileSync(path.join(folder, 'repo', '.gitignore'), 'tmp/\n');
  return { folder, files };
}

test('designs that git ignores are left out, unless the user chose their folder', { skip: !git && 'git is not installed' }, async (t) => {
  const { folder, files } = repository(t);
  const [part, ...others] = files;
  const outside = others.pop();
  assert.deepStrictEqual(await withoutIgnored(files, ''), [part, outside]);
  assert.deepStrictEqual(await withoutIgnored(files, folder), [part, outside]);
  assert.deepStrictEqual(await withoutIgnored(files, path.join(folder, 'repo')), [part, outside]);
  assert.deepStrictEqual(await withoutIgnored(others, path.join(folder, 'repo', 'tmp')), others);
  assert.deepStrictEqual(await withoutIgnored(others, path.join(folder, 'repo', 'tmp', 'deep')), others);

  // Git refuses a path that goes through a link, and would then not check the designs after it.
  fs.mkdirSync(path.join(folder, 'elsewhere'));
  fs.writeFileSync(path.join(folder, 'elsewhere', 'linked.sc'), 'design');
  fs.symlinkSync(path.join(folder, 'elsewhere'), path.join(folder, 'repo', 'a-link'), 'junction');
  const linked = path.join(folder, 'repo', 'a-link', 'linked.sc');
  assert.deepStrictEqual(await withoutIgnored([linked, ...files], ''), [linked, part, outside]);
});

test('the overview lists the designs, gives their pictures and opens them', async () => {
  const file = at('nowhere', 'part.sc');
  made.found = [file];
  // A folder that is not on this computer has no part in the tree.
  vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(at('nowhere')) }, { uri: { scheme: 'vscode-vfs', fsPath: at('owner', 'repo') } }];
  const asked = [];
  const overview = new DesignOverview(async (one) => {
    asked.push(one);
    return asked.length === 1 ? Buffer.from('png') : null;
  });
  overview.show(null);
  const panel = made.panels.at(-1);
  assert.deepStrictEqual([panel.type, panel.title, made.patterns.length], ['scPreview.designs', 'SolidCraft Designs', 0]);
  panel.tell({ ready: true });
  await until(() => panel.sent.length === 1);
  assert.strictEqual(made.patterns.at(-1), '**/*.sc');
  const { folders, groups } = panel.sent.pop();
  assert.deepStrictEqual(groups[0].designs, [{ file, title: 'part', path: 'nowhere', folder: '', time: 0 }]);
  assert.deepStrictEqual(folders.map((one) => one.place), [at('nowhere')]);

  await panel.tell({ need: file });
  assert.deepStrictEqual(panel.sent.pop(), { file, picture: `data:image/png;base64,${Buffer.from('png').toString('base64')}` });
  await panel.tell({ need: file });
  assert.deepStrictEqual(panel.sent.pop(), { file, picture: null });
  await panel.tell({ show: file });
  assert.deepStrictEqual(made.executed, [['vscode.openWith', `file:${file}`, 'scPreview.viewer', { preview: true }]]);

  // The tab can only ask for designs that it was given.
  await panel.tell({ need: at('etc', 'passwd') });
  await panel.tell({ show: at('etc', 'passwd') });
  assert.deepStrictEqual([asked.length, made.executed.length, panel.sent.length], [2, 1, 0]);
});

test('each folder has one overview, which follows the changes in it until it is closed', async () => {
  made.found = [at('cad', 'a.sc')];
  const overview = new DesignOverview(async () => null);
  const folder = vscode.Uri.file(at('cad'));
  overview.show(folder);
  const [panel, watcher] = [made.panels.at(-1), made.watchers.at(-1)];
  assert.strictEqual(panel.title, 'Designs in cad');
  const count = made.panels.length;
  overview.show(vscode.Uri.file(at('cad')));
  assert.deepStrictEqual([made.panels.length, panel.reveals], [count, 1]);

  panel.tell({ ready: true });
  await until(() => panel.sent.length === 1);
  assert.deepStrictEqual([made.patterns.at(-1).base, made.patterns.at(-1).pattern], [folder, '**/*.sc']);
  made.found.push(at('cad', 'b.sc'));
  const tell = (listeners, ...names) => listeners.forEach((listener) => listener(vscode.Uri.file(at(...names))));
  const titles = () => panel.sent.pop().groups.flatMap((group) => group.designs.map((one) => one.title));
  assert.deepStrictEqual(titles(), ['a']);
  tell(watcher.create, 'cad', 'b.sc');
  assert.deepStrictEqual(panel.sent.pop(), { changed: at('cad', 'b.sc'), time: 0 }, 'a design that is replaced has a new picture');
  await until(() => panel.sent.length);
  assert.deepStrictEqual(titles(), ['a', 'b']);
  tell(watcher.change, 'cad', 'a.sc');
  assert.deepStrictEqual(panel.sent.pop(), { changed: at('cad', 'a.sc'), time: 0 });

  // A folder that is moved here or deleted gives one event, for the folder.
  made.found.push(at('cad', 'new', 'c.sc'));
  tell(watcher.create, 'cad', 'new');
  await until(() => panel.sent.length);
  assert.deepStrictEqual(titles(), ['a', 'b', 'c']);
  made.found.pop();
  tell(watcher.remove, 'cad', 'new');
  await until(() => panel.sent.length);
  assert.deepStrictEqual(titles(), ['a', 'b']);

  // Other files do not matter.
  const asked = made.patterns.length;
  tell(watcher.create, 'cad', 'notes.txt');
  tell(watcher.change, 'cad', 'notes.txt');
  tell(watcher.remove, 'cad', 'notes.txt');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepStrictEqual([made.patterns.length, panel.sent.length], [asked, 0]);

  overview.askAgain();
  assert.deepStrictEqual(panel.sent.pop(), { again: true });

  panel.closers.forEach((listener) => listener());
  assert(watcher.disposed);
  overview.show(folder);
  assert.strictEqual(made.panels.length, count + 1);
});

test('the overview comes back in the tab that VS Code kept', async () => {
  made.found = [at('cad', 'a.sc')];
  const overview = new DesignOverview(async () => null);
  const back = (state) => {
    const panel = made.panel('scPreview.designs', 'kept');
    overview.restore(panel, state);
    return panel;
  };
  const panel = back({ folder: at('cad'), chosen: null, search: 'a' });
  assert.strictEqual(panel.webview.options.enableScripts, true);
  assert(panel.webview.html.includes(`<h1>Designs in cad</h1>`) && panel.webview.html.includes(`data-folder="${at('cad')}"`));
  panel.tell({ ready: true });
  await until(() => panel.sent.length === 1);
  assert.strictEqual(made.patterns.at(-1).base.fsPath, at('cad'));

  // The same overview was opened before the user went to the kept tab.
  const second = back({ folder: at('cad') });
  assert.deepStrictEqual([second.disposed, panel.reveals], [true, 1]);
  // Without a usable state, the tab shows the whole workspace.
  assert(back(undefined).webview.html.includes('data-folder=""'));
  assert.strictEqual(back({ folder: 3 }).disposed, true);
});

test('the tab is told when each design was last changed', async (t) => {
  const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-preview-times-')));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'part.sc');
  fs.writeFileSync(file, 'design');
  const change = (seconds) => fs.utimesSync(file, seconds, seconds);
  change(1000);
  made.found = [file];
  new DesignOverview(async () => null).show(vscode.Uri.file(folder));
  const [panel, watcher] = [made.panels.at(-1), made.watchers.at(-1)];
  panel.tell({ ready: true });
  await until(() => panel.sent.length === 1);
  assert.strictEqual(panel.sent.pop().groups[0].designs[0].time, 1000000);
  change(2000);
  watcher.change.forEach((listener) => listener(vscode.Uri.file(file)));
  assert.deepStrictEqual(panel.sent.pop(), { changed: file, time: 2000000 });
});

test('a picture that is ready late does not replace a newer one', async () => {
  const file = at('cad', 'part.sc');
  made.found = [file];
  const waiting = [];
  new DesignOverview(() => new Promise((resolve) => waiting.push(resolve))).show(null);
  const panel = made.panels.at(-1);
  panel.tell({ ready: true });
  await until(() => panel.sent.length === 1);
  panel.sent.length = 0;
  const answers = [panel.tell({ need: file }), panel.tell({ need: file })];
  waiting[1](Buffer.from('new'));
  await answers[1];
  waiting[0](null);
  await answers[0];
  assert.deepStrictEqual(panel.sent, [{ file, picture: `data:image/png;base64,${Buffer.from('new').toString('base64')}` }]);
});
