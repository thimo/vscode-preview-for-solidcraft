// The overview of all designs in a folder or in the whole workspace, as a tab with a picture per design. overview.js draws the
// tiles in that tab, and asks for a picture when its tile comes into view.
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

/** The folder of the git repository that `folder` is in, or null. */
function repositoryOf(folder) {
  for (let at = folder; ; at = path.dirname(at)) {
    if (fs.existsSync(path.join(at, '.git'))) {
      return at;
    }
    if (at === path.dirname(at)) {
      return null;
    }
  }
}

/** Those of `places` that git ignores in `repository`. None when git does not answer. */
function ignored(repository, places) {
  return new Promise((resolve) => {
    // Git ends with an error code when it ignores none of them.
    const child = execFile('git', ['check-ignore', '--stdin', '-z'], { cwd: repository, windowsHide: true, maxBuffer: 1 << 26 },
      (_err, stdout) => resolve(new Set(String(stdout || '').split('\0').filter(Boolean))));
    child.stdin.on('error', () => {});
    child.stdin.end(places.join('\0') + '\0');
  });
}

/** The real place of `folder`, because git refuses a path that goes through a link. */
function realPlace(folder) {
  try {
    return fs.realpathSync(folder);
  } catch (_) {
    return folder;
  }
}

/** `files` without those that git ignores. An ignored folder that the user chose, `folder`, is shown in full. */
async function withoutIgnored(files, folder) {
  const chosen = folder && realPlace(folder);
  const parents = new Map();
  const repositories = new Map();
  const real = new Map();
  for (const file of files) {
    const parent = path.dirname(file);
    if (!parents.has(parent)) {
      const place = realPlace(parent);
      parents.set(parent, { place, repository: repositoryOf(place) });
    }
    const { place, repository } = parents.get(parent);
    real.set(file, path.join(place, path.basename(file)));
    if (repository) {
      repositories.set(repository, [...(repositories.get(repository) || []), real.get(file)]);
    }
  }
  const hidden = new Set();
  await Promise.all([...repositories].map(async ([repository, own]) => {
    const inside = chosen && chosen.startsWith(repository + path.sep);
    const found = await ignored(repository, inside ? [chosen, ...own] : own);
    if (!inside || !found.has(chosen)) {
      found.forEach((file) => hidden.add(file));
    }
  }));
  return files.filter((file) => !hidden.has(real.get(file)));
}

/**
 * The folders and the groups of the designs `files`, for the overview. A path starts at the folder that `tops`, the folders of the
 * workspace, share. Without them it starts at the folder that all designs share.
 * `folders` is the tree of the folders with more than one design, each with its number of designs, its level and its place on
 * the disk.
 * `groups` are the designs per heading. A folder has headings for the folders in it when those have folders themselves,
 * and a folder with all designs always has. Otherwise its designs are together, because a heading for a few designs is too much.
 */
function grouped(files, tops = []) {
  if (!files.length) {
    return { folders: [], groups: [] };
  }
  const places = files.map((file) => path.dirname(file).split(path.sep));
  let depth = 0;
  const shared = [...places, ...tops.map((top) => top.split(path.sep))];
  while (shared.every((parts) => depth < parts.length && parts[depth] === places[0][depth])) {
    depth++;
  }
  const make = (name, parent) => ({
    path: parent ? `${parent.path}/${name}` : name, name, designs: [], below: new Map(),
    place: parent ? path.join(parent.place, name) : places[0].slice(0, depth).join(path.sep) || path.sep,
  });
  const root = make(places[0][depth - 1] || path.sep, null);
  files.forEach((file, i) => {
    let folder = root;
    for (const name of places[i].slice(depth)) {
      if (!folder.below.has(name)) {
        folder.below.set(name, make(name, folder));
      }
      folder = folder.below.get(name);
    }
    folder.designs.push({ file, title: path.basename(file, path.extname(file)), path: folder.path });
  });

  // A folder with one design is not a folder of the tree. That design is with those of the folder above it.
  const trim = (folder) => {
    for (const [name, one] of folder.below) {
      trim(one);
      if (!one.below.length && one.designs.length === 1) {
        folder.designs.push(...one.designs);
        folder.below.delete(name);
      }
    }
    folder.below = [...folder.below.values()].sort((a, b) => byName(a.name, b.name));
  };
  trim(root);

  const all = (folder) => [...folder.designs, ...folder.below.flatMap(all)];
  const folders = [];
  const groups = [];
  const add = (folder, designs) => designs.length && groups.push({
    path: folder.path,
    designs: designs.map((design) => {
      const place = design.path.slice(folder.path.length + 1);
      // The folder is left out when the name of the design starts with it, as in valve-cap/valve-cap-r1.sc.
      return { ...design, folder: design.title.toLowerCase().startsWith(place.toLowerCase()) ? '' : place };
    }).sort((a, b) => byName(a.title, b.title) || byName(a.folder, b.folder)),
  });
  const walk = (folder, level, apart) => {
    folders.push({ place: folder.place, path: folder.path, name: folder.name, level, count: all(folder).length });
    const split = apart && (all(folder).length === files.length || folder.below.some((one) => one.below.length));
    if (apart) {
      add(folder, split ? folder.designs : all(folder));
    }
    folder.below.forEach((one) => walk(one, level + 1, split));
  };
  walk(root, 0, true);
  return { folders, groups };
}

/** When `file` was last changed, in milliseconds, or 0 when it is gone. */
function timeOf(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch (_) {
    return 0;
  }
}

const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function overviewPage(webview, title, folder) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const script = webview.asWebviewUri(vscode.Uri.file(path.join(__dirname, 'overview.js')));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { margin: 0; padding: 0 16px 16px; font-family: var(--vscode-font-family); color: var(--vscode-foreground);
    /* The colour of VS Code for less important text is the same as that of other text in some themes. */
    --quiet: color-mix(in srgb, var(--vscode-foreground) 70%, transparent); }
  [hidden] { display: none !important; }
  header { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 0;
    background: var(--vscode-editor-background); }
  h1 { font-size: 13px; font-weight: 600; margin: 0; }
  h2 { display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px; font-size: 13px; font-weight: 400; margin: 0 0 10px;
    padding: 6px 10px; border-radius: 4px; color: var(--vscode-descriptionForeground);
    background: color-mix(in srgb, var(--vscode-foreground) 7%, transparent); }
  section:not([hidden]) ~ section h2 { margin-top: 20px; }
  h2 button { padding: 0; font: inherit; color: inherit; background: none; border: 0; cursor: pointer; }
  h2 button:hover { text-decoration: underline; }
  h2 button:last-of-type { font-weight: 600; color: var(--vscode-foreground); }
  .number { font-size: 12px; font-weight: 400; color: var(--quiet); }
  #chooser { position: relative; flex: 0 1 220px; min-width: 120px; }
  #folder, #folders div, #orders div { display: flex; align-items: center; gap: 6px; box-sizing: border-box; width: 100%; font-size: 13px;
    cursor: pointer; }
  #folder { padding: 4px 6px; font-family: inherit; border-radius: 2px; color: var(--vscode-dropdown-foreground);
    background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border, transparent); }
  #folder .name, #folders .name { flex: 1; overflow: hidden; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
  #chooser svg, #sorter svg { flex: none; width: 16px; height: 16px; fill: none; stroke: currentColor; }
  #folders { min-width: 100%; width: 290px; max-height: calc(100vh - 70px); overflow-y: auto; }
  #folders, #orders { position: absolute; z-index: 1; max-width: calc(100vw - 16px); top: calc(100% + 2px); left: 0; box-sizing: border-box; padding: 4px; border-radius: 4px;
    color: var(--vscode-menu-foreground);
    background: var(--vscode-menu-background); border: 1px solid var(--vscode-menu-border, var(--vscode-widget-border, transparent));
    box-shadow: 0 2px 8px var(--vscode-widget-shadow); }
  #folders div, #orders div { height: 22px; padding-right: 6px; border-radius: 3px; }
  #folders div:hover, #orders div:hover { background: var(--vscode-list-hoverBackground); }
  #folders [aria-selected=true] { color: var(--vscode-list-activeSelectionForeground); background: var(--vscode-list-activeSelectionBackground); }
  #folders [aria-selected=true] .number { color: inherit; }
  #sorter { position: relative; margin-left: -4px; }
  #sort { display: flex; padding: 4px; color: var(--vscode-icon-foreground); background: none; border: 0; border-radius: 4px; cursor: pointer; }
  #sort:hover, #sort[aria-expanded=true] { background: var(--vscode-toolbar-hoverBackground); }
  #orders div { padding: 0 12px 0 6px; white-space: nowrap; }
  #orders [aria-checked=false] svg { visibility: hidden; }
  #search { flex: 0 1 260px; box-sizing: border-box; padding: 4px 6px; font: inherit; font-size: 13px; border-radius: 2px;
    color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, var(--vscode-panel-border, transparent)); }
  #search::placeholder { color: var(--vscode-input-placeholderForeground); }
  :focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  #count, #none { color: var(--vscode-descriptionForeground); font-size: 12px; }
  #all { padding: 0; font: inherit; font-size: 12px; color: var(--vscode-textLink-foreground); background: none; border: 0; cursor: pointer; }
  #all:hover { text-decoration: underline; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 10px; }
  .tile { display: flex; flex-direction: column; min-width: 0; padding: 8px; text-align: left; font: inherit; font-size: 13px; cursor: pointer;
    color: inherit; background: none; border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border, transparent));
    border-radius: 4px; }
  .tile:hover { background: var(--vscode-list-hoverBackground); }
  .tile .picture { display: flex; align-items: center; justify-content: center; width: 100%; aspect-ratio: 4 / 3; margin-bottom: 6px;
    color: var(--vscode-descriptionForeground); font-size: 12px; }
  .tile img { width: 100%; height: 100%; object-fit: contain; }
  .folder { display: block; margin-top: 3px; font-size: 12px; color: var(--quiet); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* A long name takes a second line, because the revision is often at its end. */
  .title { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
</style>
</head>
<body data-folder="${escapeHtml(folder)}">
<header>
<h1>${escapeHtml(title)}</h1>
<div id="chooser" hidden>
<button id="folder" title="Choose a folder" aria-haspopup="tree" aria-expanded="false" aria-controls="folders"></button>
<div id="folders" role="tree" aria-label="Folders" hidden></div>
</div>
<input id="search" type="search" placeholder="Search designs" aria-label="Search designs">
<div id="sorter">
<button id="sort" title="Choose the order of the designs" aria-label="Choose the order of the designs" aria-haspopup="menu" aria-expanded="false" aria-controls="orders"><svg viewBox="0 0 16 16"><path d="M4.5 3v10M2 10.5 4.5 13 7 10.5M9 4h5M9 8h4M9 12h2.5"/></svg></button>
<div id="orders" role="menu" aria-label="Order" hidden></div>
</div>
<span id="count" role="status"></span>
<button id="all" hidden>Show all folders</button>
</header>
<p id="none" hidden></p>
<main id="groups"></main>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}

const options = () => ({ enableScripts: true, localResourceRoots: [vscode.Uri.file(__dirname)] });

const titleOf = (folder) => (folder ? `Designs in ${path.basename(folder)}` : 'SolidCraft Designs');

class DesignOverview {
  /** `picture` resolves to the PNG that is shown for a design, or to null. */
  constructor(picture) {
    this.picture = picture;
    // The open overviews, by their folder. The one of the whole workspace has an empty name.
    this.open = new Map();
  }

  /** Lets the open overviews ask again for the pictures that they did not get. */
  askAgain() {
    for (const panel of this.open.values()) {
      panel.webview.postMessage({ again: true });
    }
  }

  /** Shows the designs in `folder` and below it, or those of the whole workspace. */
  show(folder) {
    const key = folder ? folder.fsPath : '';
    if (this.open.has(key)) {
      this.open.get(key).reveal();
      return;
    }
    this.fill(vscode.window.createWebviewPanel('scPreview.designs', titleOf(key), vscode.ViewColumn.Active, {
      ...options(), retainContextWhenHidden: true,
    }), folder);
  }

  /** Fills the tab `panel` that VS Code gives back after the window was loaded again. `state` is what overview.js kept. */
  restore(panel, state) {
    const key = state && typeof state.folder === 'string' ? state.folder : '';
    if (this.open.has(key)) {
      // VS Code only gives the tab back when the user goes to it, and the same overview can be opened before that.
      panel.dispose();
      this.open.get(key).reveal();
      return;
    }
    panel.webview.options = options();
    this.fill(panel, key ? vscode.Uri.file(key) : null);
  }

  /** Shows the designs in `folder`, or those of the whole workspace, in the tab `panel`. */
  fill(panel, folder) {
    const key = folder ? folder.fsPath : '';
    this.open.set(key, panel);
    const { webview } = panel;
    const pattern = folder ? new vscode.RelativePattern(folder, '**/*.sc') : '**/*.sc';
    let closed = false;
    let turn = 0;
    let timer;
    let shown = new Set();
    // The number of the newest request for a picture, by file.
    const requests = new Map();

    const list = async () => {
      const mine = ++turn;
      const found = (await vscode.workspace.findFiles(pattern)).filter((uri) => uri.scheme === 'file').map((uri) => uri.fsPath);
      const files = await withoutIgnored(found, key);
      if (mine === turn && !closed) {
        shown = new Set(files);
        const tops = (vscode.workspace.workspaceFolders || []).filter(({ uri }) => uri.scheme === 'file').map(({ uri }) => uri.fsPath);
        const { folders, groups } = grouped(files, folder ? [key] : tops);
        groups.forEach(({ designs }) => designs.forEach((design) => (design.time = timeOf(design.file))));
        webview.postMessage({ folders, groups });
      }
    };
    webview.onDidReceiveMessage(async (message) => {
      if (message.ready) {
        list();
      } else if (message.show && shown.has(message.show)) {
        // In the temporary tab that the next design takes over, as after a click in the explorer.
        vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(message.show), 'scPreview.viewer', { preview: true });
      } else if (message.need && shown.has(message.need)) {
        const mine = (requests.get(message.need) || 0) + 1;
        requests.set(message.need, mine);
        const png = await this.picture(message.need);
        // Drawing a picture takes time, and the design can have a newer one by then.
        if (!closed && requests.get(message.need) === mine) {
          webview.postMessage({ file: message.need, picture: png ? `data:image/png;base64,${png.toString('base64')}` : null });
        }
      }
    });

    // All files, because VS Code only tells the name of the folder when a whole folder is moved or deleted.
    const watcher = vscode.workspace.createFileSystemWatcher(folder ? new vscode.RelativePattern(folder, '**') : '**');
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(list, 300);
    };
    // A saved design has a new picture. Its tile asks for it when it is in view.
    const changed = ({ fsPath }) => {
      if (path.extname(fsPath) === '.sc') {
        webview.postMessage({ changed: fsPath, time: timeOf(fsPath) });
      }
    };
    watcher.onDidChange(changed);
    watcher.onDidCreate((uri) => {
      changed(uri);
      if (['.sc', ''].includes(path.extname(uri.fsPath))) {
        later();
      }
    });
    watcher.onDidDelete(({ fsPath }) => {
      if ([...shown].some((file) => file === fsPath || file.startsWith(fsPath + path.sep))) {
        later();
      }
    });
    panel.onDidDispose(() => {
      closed = true;
      clearTimeout(timer);
      watcher.dispose();
      this.open.delete(key);
    });
    webview.html = overviewPage(webview, titleOf(key), key);
  }
}

module.exports = { DesignOverview, grouped, withoutIgnored, overviewPage };
