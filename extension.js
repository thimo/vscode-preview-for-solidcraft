// Shows a SolidCraft design file (.sc) in a tab. The small picture stored in the file is shown at once, then a sharp one
// that SolidCraft's command line program draws, and then a 3D model from the same program. viewer.js draws the model.
const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { readEntry } = require('./sczip');
const ScControls = require('./controls');
const { DesignOverview } = require('./designs');

const WINDOWS = process.platform === 'win32';
const SECTION = 'previewForSolidcraft';

/** The file in which SolidCraft keeps its settings. It is only read. The folders are those of eframe's storage_dir(). */
function settingsFile() {
  const { SOLIDCRAFT_SETTINGS_DIR, APPDATA, XDG_DATA_HOME } = process.env;
  const home = os.homedir();
  let folder;
  if (SOLIDCRAFT_SETTINGS_DIR) {
    folder = SOLIDCRAFT_SETTINGS_DIR;
  } else if (WINDOWS) {
    folder = path.join(APPDATA || path.join(home, 'AppData', 'Roaming'), 'SolidCraft', 'data');
  } else if (process.platform === 'darwin') {
    folder = path.join(home, 'Library', 'Application Support', 'SolidCraft');
  } else {
    const data = XDG_DATA_HOME && path.isAbsolute(XDG_DATA_HOME) ? XDG_DATA_HOME : path.join(home, '.local', 'share');
    folder = path.join(data, 'solidcraft');
  }
  return path.join(folder, 'app.ron');
}

/** The text of SolidCraft's settings: empty without the file, and null when the file cannot be read now. */
function settingsText() {
  try {
    return fs.readFileSync(settingsFile(), 'utf8');
  } catch (err) {
    return err.code === 'ENOENT' ? '' : null;
  }
}

/** The controls that follow from the text of SolidCraft's settings and the settings of VS Code. */
function controlsFrom(text) {
  const settings = vscode.workspace.getConfiguration(SECTION);
  const names = ['controls', 'orbit', 'scrolling', 'zoomSpeed', 'reverseZoom', 'zoomTo', 'animation'];
  return ScControls.resolve(ScControls.readPrefs(text), Object.fromEntries(names.map((name) => [name, settings.get(name)])));
}

/** The path of SolidCraft's command line program, or null when it is not found. */
function findCli() {
  const name = WINDOWS ? 'solidcraft-cli.exe' : 'solidcraft-cli';
  const { ProgramFiles, LOCALAPPDATA } = process.env;
  const places = [
    vscode.workspace.getConfiguration(SECTION).get('programPath'),
    process.env.SOLIDCRAFT_CLI,
    '/Applications/SolidCraft.app/Contents/MacOS/solidcraft-cli',
    // The two folders of the Windows installer: for all users, and for one user.
    ProgramFiles && path.join(ProgramFiles, 'SolidCraft', name),
    LOCALAPPDATA && path.join(LOCALAPPDATA, 'Programs', 'SolidCraft', name),
    ...(process.env.PATH || '').split(path.delimiter).map((dir) => dir && path.join(dir, name)),
    // The Linux AppImage puts the program here, and this folder is not always in PATH.
    path.join(os.homedir(), '.local', 'bin', name),
  ];
  return places.find((place) => place && isFile(place)) || null;
}

function isFile(place) {
  try {
    return fs.statSync(place).isFile();
  } catch (_) {
    return false;
  }
}

/** A part of the name of kept files, so that another program in the settings makes its own. */
function programKey() {
  const chosen = vscode.workspace.getConfiguration(SECTION).get('programPath');
  return chosen ? `|${chosen}` : '';
}

/** The SolidCraft app in the same folder as the command line program, or null. On a Mac this is the app bundle. */
function findApp() {
  const cli = findCli();
  if (!cli) {
    return null;
  }
  if (process.platform === 'darwin') {
    const bundle = /^(.*\.app)\/Contents\//.exec(cli);
    return bundle && bundle[1];
  }
  const app = path.join(path.dirname(fs.realpathSync(cli)), WINDOWS ? 'solidcraft.exe' : 'solidcraft');
  return fs.existsSync(app) ? app : null;
}

/** Opens `file` in the SolidCraft app, or in the program set for .sc files when the app is not found. */
function openInSolidCraft(file) {
  const failed = (reason) => vscode.window.showErrorMessage('Could not open the design in SolidCraft: ' + reason);
  const app = findApp();
  if (process.platform === 'darwin') {
    execFile('/usr/bin/open', ['-a', app || 'SolidCraft', file], (err, _stdout, stderr) => {
      if (err) {
        failed(String(stderr || err.message).trim());
      }
    });
  } else if (app) {
    const child = spawn(app, [file], { detached: true, stdio: 'ignore' });
    child.on('error', (err) => failed(err.message));
    child.unref();
  } else {
    vscode.env.openExternal(vscode.Uri.file(file)).then(
      (opened) => opened || failed('no program is set for .sc files.'),
      (err) => failed(err.message)
    );
  }
}

/** Stops a program that make() started. */
function stop(child) {
  if (WINDOWS) {
    // The command line program starts the app to do the work, and Windows does not stop that one with it.
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    child.kill();
  }
}

const VIEWS = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom'];
const WIDTH = 2400;
const HEIGHT = 1800;

const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(webview, title) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const scripts = ['camera.js', 'axes.js', 'controls.js', 'glb.js', 'spacemouse.js', 'viewer.js'].map((name) => {
    const address = webview.asWebviewUri(vscode.Uri.file(path.join(__dirname, name)));
    return `<script nonce="${nonce}" src="${address}"></script>`;
  }).join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; connect-src ${webview.cspSource} https://127.51.68.120:8181 wss://127.51.68.120:*; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { position: relative; margin: 0; padding: 12px 16px; box-sizing: border-box; height: 100vh; display: flex; flex-direction: column;
    font-family: var(--vscode-font-family); color: var(--vscode-foreground); }
  [hidden] { display: none !important; }
  h1 { font-size: 13px; font-weight: 600; margin: 0 0 8px; }
  p { margin: 0 0 8px; color: var(--vscode-descriptionForeground); font-size: 12px; }
  .loading { font-size: 12px; font-weight: 400; margin-left: 12px; color: var(--vscode-descriptionForeground); }
  .loading::before { content: ''; display: inline-block; width: 9px; height: 9px; margin-right: 6px; vertical-align: -1px;
    border-radius: 50%; border: 2px solid var(--vscode-progressBar-background); border-top-color: transparent;
    animation: turn 0.8s linear infinite; }
  @keyframes turn { to { transform: rotate(360deg); } }
  .stage { position: relative; flex: 1; min-height: 160px; overflow: hidden; }
  .stage > * { position: absolute; }
  /* VS Code limits every picture to the size of the tab, which squeezes a picture that is placed partly outside it. */
  #picture { max-width: none; max-height: none; }
  /* The axis widget has the sizes of the one in SolidCraft, with the two buttons on the rim of the circle.
     The buttons of the preview itself are to the left of it. */
  .corner { position: absolute; z-index: 1; top: 8px; right: 12px; width: 104px; height: 104px;
    --chip: var(--vscode-editorWidget-background, #f5f6f8); --ink: var(--vscode-foreground, #36445a);
    --rim: color-mix(in srgb, var(--vscode-foreground, #36445a) 20%, var(--vscode-editor-background, #fff)); }
  .corner.alone { width: 0; }
  .vscode-light .corner { --ink: #36445a; }
  h1, #note, #missing { margin-right: 190px; }
  #missing { font-size: 13px; }
  #axes { display: block; width: 104px; height: 104px; touch-action: none; cursor: grab; }
  #axes .ring { fill: var(--chip); fill-opacity: 0.6; stroke: var(--rim); }
  #axes:hover .ring { fill-opacity: 1; }
  #axes .centre { fill: var(--ink); stroke: var(--chip); stroke-width: 1.4; }
  #axes .minus circle { fill: var(--chip); }
  #axes text { fill: #fff; font: 700 12.5px var(--vscode-font-family); text-anchor: middle; dominant-baseline: central;
    user-select: none; }
  .corner button { position: absolute; top: 2.5px; box-sizing: border-box; margin: 0; padding: 4.5px; cursor: pointer; width: 25px; height: 25px;
    border-radius: 50%; color: var(--ink); background: var(--chip); border: 1px solid var(--rim); }
  .corner button:hover { background: var(--vscode-editor-background, #fff); }
  .corner button svg { display: block; width: 100%; height: 100%; }
  #again { left: -27.5px; }
  /* The logo has no circle and stands apart, because it leaves the preview. */
  .corner #open { left: -67.5px; padding: 1px; border: 0; border-radius: 4px; background: none; }
  .corner #open:hover { background: var(--vscode-toolbar-hoverBackground, rgba(128, 128, 128, 0.2)); }
  #home { left: 2.5px; }
  #around { right: 2.5px; }
  canvas { inset: 0; width: 100%; height: 100%; }
  canvas { cursor: grab; touch-action: none; }
  canvas.held { cursor: grabbing; }
</style>
</head>
<body>
<div class="corner">
<svg id="axes" viewBox="-52 -52 104 104"></svg>
<button id="open" title="Open in SolidCraft"><svg viewBox="116.406 53.364 791.188 904.436"><defs><linearGradient id="sc1" x1="619.14" y1="179.734" x2="694.687" y2="396.761" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1d63c6"/><stop offset="1" stop-color="#15499e"/></linearGradient><linearGradient id="sc2" x1="619.14" y1="413.244" x2="790.839" y2="605.547" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#459fff"/><stop offset="1" stop-color="#2379e7"/></linearGradient><linearGradient id="sc3" x1="632.876" y1="399.508" x2="783.971" y2="968.175" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1b66cf"/><stop offset="1" stop-color="#124596"/></linearGradient><linearGradient id="sc4" x1="207.063" y1="303.357" x2="426.837" y2="968.175" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#258df5"/><stop offset="1" stop-color="#1461da"/></linearGradient><linearGradient id="sc5" x1="385.63" y1="53.364" x2="522.989" y2="510.769" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#51adff"/><stop offset="1" stop-color="#2b83f1"/></linearGradient></defs><g><path d="M547.883 282.66 L709.797 188.211 L709.797 375.985 Z" fill="url(#sc1)"/><path d="M727.797 593.626 L727.797 407.136 L889.571 500.381 Z" fill="url(#sc2)"/><path d="M530 521.17 L691.797 427.912 L691.797 655.928 L907.594 531.545 L907.594 740.159 L530 957.8 Z" fill="url(#sc3)"/><path d="M116.406 510.769 L116.406 303.529 L494 521.17 L494 957.8 L314.203 854.167 L314.203 624.777 Z" fill="url(#sc4)"/><path d="M134.374 272.334 L512 53.364 L691.828 157.015 L476.117 282.846 L673.752 396.761 L512 489.993 Z" fill="url(#sc5)"/></g></svg></button>
<button id="again" title="Load the design again"><svg viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M12.9 9.6A5.2 5.2 0 1 1 11.6 4.3"/><path fill="currentColor" stroke="currentColor" stroke-width="0.8" stroke-linejoin="round" d="M13.6 1.8v4.6H9z"/></svg></button>
<button id="home" title="Show the Iso view"><svg viewBox="0 0 16 16"><path fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" d="M8 2.2 2 7.3V13.8H6.3V10.4a.6.6 0 0 1 .6-.6h2.2a.6.6 0 0 1 .6.6v3.4H14V7.3z"/></svg></button>
<button id="around" title="Turn the model half a turn" hidden><svg viewBox="0 0 16 16"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M3 13V6.2a4 4 0 0 1 8 0V9.5"/><path fill="currentColor" stroke="currentColor" stroke-width="0.8" stroke-linejoin="round" d="M7.8 9.6h6.4L11 13.6z"/></svg></button></div>
<h1>${escapeHtml(title)}<span id="loading" class="loading" hidden>Loading 3D model</span></h1>
<p id="note" hidden></p>
<p id="missing" hidden><a href="https://solidcraft.io">Install SolidCraft</a> to see the 3D model, or <a href="#" id="path">set the path of solidcraft-cli</a>.</p>
<div class="stage"><img id="picture" alt="Preview of ${escapeHtml(title)}" hidden><canvas id="model" hidden></canvas></div>
${scripts}
</body>
</html>`;
}

/** The picture SolidCraft stored in the file at the last save, or null. */
function storedPicture(file) {
  try {
    return readEntry(fs.readFileSync(file), 'cache/thumbnail.png');
  } catch (_) {
    return null;
  }
}

// Files that SolidCraft is making, by their final name, so that one file is never made twice at once.
const making = new Map();

const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex');

/** The name of the kept picture of `file` from `view`, for the version of the file on disk now. */
function keptName(file, view, cacheDir) {
  const stat = fs.statSync(file);
  return path.join(cacheDir, `picture-${sha1(file)}-` + sha1(`${stat.mtimeMs}|${stat.size}|${view}|${WIDTH}${programKey()}`) + '.png');
}

/** An export that takes longer than this is stopped. */
const MODEL_MINUTES = 20;

/** The name of the kept 3D model of `file`, for the version of the file on disk now. */
function modelName(file, cacheDir) {
  const stat = fs.statSync(file);
  return path.join(cacheDir, `model-${sha1(file)}-` + sha1(`${stat.mtimeMs}|${stat.size}${programKey()}`) + '.glb');
}

/** Removes the 3D models of older versions of `file`, and stops SolidCraft where it is still making one. */
function dropOldModels(file, cacheDir) {
  const keep = modelName(file, cacheDir);
  const old = (name) => path.basename(name).startsWith(`model-${sha1(file)}-`) && name !== keep;
  for (const [out, job] of making) {
    if (old(out)) {
      making.delete(out);
      stop(job.child);
    }
  }
  removeKept(cacheDir, old);
}

/** Removes the pictures of older versions of `file`. One that is still being drawn goes on, because a tab can wait for it. */
function dropOldPictures(file, cacheDir) {
  const keep = VIEWS.map((view) => keptName(file, view, cacheDir));
  removeKept(cacheDir, (name) => path.basename(name).startsWith(`picture-${sha1(file)}-`) && !keep.includes(name));
}

/** Removes the kept files for which `unwanted` is true. */
function removeKept(cacheDir, unwanted) {
  try {
    for (const name of fs.readdirSync(cacheDir).map((entry) => path.join(cacheDir, entry)).filter(unwanted)) {
      // A file with a temporary name can belong to a program that is still running, here or in another window.
      if (!/\.part\.\w+$/.test(name) || Date.now() - fs.statSync(name).mtimeMs > MODEL_MINUTES * 60000) {
        fs.rmSync(name, { force: true });
      }
    }
  } catch (_) {
    // A file that cannot be removed only takes up space.
  }
}

/** A kept file that was not used for this long is removed. */
const KEEP_DAYS = 30;

/** Removes the files that were not used for a long time, such as those of designs that were deleted or moved. */
function dropUnused(cacheDir) {
  // Without SolidCraft, a removed file cannot be made again.
  if (findCli()) {
    removeKept(cacheDir, (name) => Date.now() - fs.statSync(name).mtimeMs > KEEP_DAYS * 24 * 3600000);
  }
}

/** Removes the kept pictures of `file`, and the kept 3D model, so that all are made again. */
function forget(file, cacheDir) {
  for (const view of VIEWS) {
    try {
      fs.rmSync(keptName(file, view, cacheDir), { force: true });
    } catch (_) {
      // A picture that cannot be removed is drawn over.
    }
  }
  try {
    // An export of this version that is still running goes on, because another tab can be waiting for it.
    fs.rmSync(modelName(file, cacheDir), { force: true });
  } catch (_) {
    // A model that cannot be removed is shown again.
  }
}

/**
 * Has SolidCraft's command line program make the file `out`. `args` gives its arguments for the name to write to, and
 * `script`, when given, the commands to run for that name.
 * Resolves when the file is there, at once when it was kept.
 */
function make(out, args, minutes, what, script) {
  if (fs.existsSync(out)) {
    try {
      // The time of the file tells when it was last used, for dropUnused().
      fs.utimesSync(out, new Date(), new Date());
    } catch (_) {
      // The file can still be shown.
    }
    return Promise.resolve();
  }
  if (making.has(out)) {
    return making.get(out).done;
  }
  const cli = findCli();
  if (!cli) {
    return Promise.reject(Object.assign(new Error('SolidCraft was not found.'), { missing: true }));
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // SolidCraft writes to a temporary name. The file gets its final name when it is complete.
  const extension = path.extname(out);
  const part = `${out.slice(0, -extension.length)}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.part${extension}`;
  const job = {};
  job.done = new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      stop(job.child);
    }, minutes * 60000);
    const finished = (err, _stdout, stderr) => {
      clearTimeout(timer);
      if (making.get(out) === job) {
        making.delete(out);
      }
      if (err || !fs.existsSync(part)) {
        fs.rmSync(part, { force: true });
        const last = late
          ? `it was not ready after ${minutes} minutes.`
          : String(stderr || (err && err.message) || '').trim().split('\n').pop();
        reject(new Error(`SolidCraft could not ${what}: ${last}`));
        return;
      }
      try {
        fs.renameSync(part, out);
        resolve();
      } catch (error) {
        reject(error);
      }
    };
    try {
      job.child = execFile(cli, args(part), { windowsHide: true }, finished);
    } catch (error) {
      // The file is there, but the system cannot run it as a program.
      finished(error);
      return;
    }
    // An error here means that the program stopped early, which the function above already reports.
    job.child.stdin.on('error', () => {});
    job.child.stdin.end(script ? JSON.stringify(script(part)) : '');
  });
  if (job.child) {
    making.set(out, job);
  }
  return job.done;
}

/** Draws `file` from `view`. Resolves to the PNG, kept per saved version. */
async function drawnPicture(file, view, cacheDir) {
  const out = keptName(file, view, cacheDir);
  // Without SolidCraft, a removed picture cannot be made again.
  if (findCli()) {
    dropOldPictures(file, cacheDir);
  }
  await make(out, (part) => ['snapshot', file, '--out', part, '--width', String(WIDTH), '--height', String(HEIGHT),
    '--view', view, '--no-grid', '--no-axes', '--transparent', '--quality', 'fine'], 2, 'draw the picture');
  return fs.readFileSync(out);
}

/** Resolves to the picture for the overview: the stored one, or else one that SolidCraft draws. Null when there is neither. */
function overviewPicture(cacheDir) {
  // One drawing at a time, because a folder can have many designs without a stored picture.
  let last = Promise.resolve();
  return (file) => {
    const stored = storedPicture(file);
    if (stored) {
      return Promise.resolve(stored);
    }
    last = last.then(() => drawnPicture(file, 'iso', cacheDir)).catch(() => null);
    return last;
  };
}

/** Exports the visible bodies of `file` as a 3D model. Resolves to the name of the GLB file, of which only the newest is kept. */
async function exportedModel(file, cacheDir) {
  const out = modelName(file, cacheDir);
  if (findCli()) {
    dropOldModels(file, cacheDir);
  }
  await make(out, () => ['run', '-', '--in', file, '--quiet', '--allow-errors'], MODEL_MINUTES, 'export the 3D model',
    (part) => [{ command: 'file.export', params: { path: part, visible_only: true } }]);
  return out;
}

/** Draws every other view in the background, one after the other, so that a click on a view shows it at once. */
async function drawOtherViews(file, first, cacheDir) {
  for (const view of VIEWS) {
    if (view !== first) {
      try {
        await drawnPicture(file, view, cacheDir);
      } catch (_) {
        return;
      }
    }
  }
}

class ScPreviewProvider {
  constructor(cacheDir) {
    this.cacheDir = cacheDir;
    // The open previews, each with the functions that load its design: `show` uses what is kept, `again` makes it anew.
    this.open = new Map();
    this.controls = controlsFrom(settingsText() || '');
  }

  /** Sends the controls to the open previews when the settings have changed them. */
  updateControls(tries = 5) {
    clearTimeout(this.retry);
    const text = settingsText();
    if (text === null && tries) {
      // Windows refuses to read the file for a moment while SolidCraft replaces it.
      this.retry = setTimeout(() => this.updateControls(tries - 1), 200);
      return;
    }
    const controls = controlsFrom(text || '');
    if (JSON.stringify(controls) !== JSON.stringify(this.controls)) {
      this.controls = controls;
      for (const panel of this.open.keys()) {
        panel.webview.postMessage({ controls });
      }
    }
  }

  /** Tells a preview whether the user works in it, so that a 3D mouse moves only that one. */
  tellActive(panel) {
    panel.webview.postMessage({ active: panel.active && vscode.window.state.focused });
  }

  /** Loads the designs of the open previews with the program that is set now. */
  showAll() {
    for (const { show } of this.open.values()) {
      show();
    }
  }

  /** Draws the picture of the preview that has the focus again. */
  refreshActive() {
    for (const [panel, { again }] of this.open) {
      if (panel.active) {
        again();
      }
    }
  }

  openCustomDocument(uri) {
    return { uri, dispose() {} };
  }

  async resolveCustomEditor(document, panel) {
    const file = document.uri.fsPath;
    const name = path.basename(file);
    const { webview } = panel;
    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.file(__dirname), vscode.Uri.file(this.cacheDir)],
    };
    let view = 'iso';
    let turn = 0;
    let pictureTurn = 0;
    const send = (message) => webview.postMessage(message);
    const asData = (png) => (png ? `data:image/png;base64,${png.toString('base64')}` : '');

    const showPicture = async () => {
      const mine = ++pictureTurn;
      try {
        const png = await drawnPicture(file, view, this.cacheDir);
        if (mine === pictureTurn) {
          send({ picture: asData(png) });
        }
      } catch (err) {
        // Without SolidCraft, a kept 3D model can still be shown. The tab tells what to do when there is none.
        if (mine === pictureTurn && !err.missing) {
          send({ note: err.message });
        }
      }
    };

    // Without a 3D model the pictures of the other views are drawn ahead, so that a click on a view shows it at once.
    const stayWithPictures = (reason, missing = false) => {
      send({ model: null, loading: false, note: reason, missing });
      if (missing) {
        return;
      }
      showPicture();
      drawOtherViews(file, view, this.cacheDir);
    };

    const show = async () => {
      const mine = ++turn;
      send({ picture: asData(storedPicture(file)), loading: true, note: '' });
      if (findCli()) {
        send({ missing: false });
      }
      showPicture();
      try {
        const model = await exportedModel(file, this.cacheDir);
        if (mine === turn) {
          // The number makes the address new, so that a refresh does not get the previous model.
          send({ missing: false, model: `${webview.asWebviewUri(vscode.Uri.file(model))}?${Date.now()}` });
        }
      } catch (err) {
        if (mine === turn) {
          stayWithPictures(err.missing ? '' : err.message, err.missing);
        }
      }
    };

    const again = () => {
      // Without SolidCraft, what is kept cannot be made again.
      if (findCli()) {
        forget(file, this.cacheDir);
      }
      show();
    };
    this.open.set(panel, { show, again });
    webview.onDidReceiveMessage((message) => {
      if (message.ready) {
        send({ controls: this.controls });
        this.tellActive(panel);
        show();
      } else if (VIEWS.includes(message.view)) {
        view = message.view;
        if (message.still) {
          showPicture();
        }
      } else if (message.again) {
        again();
      } else if (message.open) {
        openInSolidCraft(file);
      } else if (message.settings) {
        vscode.commands.executeCommand('workbench.action.openSettings', `${SECTION}.programPath`);
      } else if (message.failed) {
        stayWithPictures(message.failed, !findCli());
      }
    });
    // Load the design again when SolidCraft saves the file. The name is not used as the pattern, because characters such as
    // [ and ] have a meaning there.
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), '*')
    );
    const saved = (uri) => {
      if (path.basename(uri.fsPath) === name) {
        show();
      }
    };
    watcher.onDidChange(saved);
    watcher.onDidCreate(saved);
    panel.onDidChangeViewState(() => this.tellActive(panel));
    panel.onDidDispose(() => {
      turn++;
      pictureTurn++;
      this.open.delete(panel);
      watcher.dispose();
    });
    webview.html = page(webview, name);
  }
}

function activate(context) {
  const cacheDir = path.join(context.globalStorageUri.fsPath, 'pictures');
  const provider = new ScPreviewProvider(cacheDir);
  const overview = new DesignOverview(overviewPicture(cacheDir));
  dropUnused(cacheDir);
  const file = settingsFile();
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file))
  );
  const update = () => provider.updateControls();
  // VS Code starts the extension when there is a design. From then on, the menu of a folder has the overview.
  vscode.commands.executeCommand('setContext', 'scPreview.hasDesigns', true);
  watcher.onDidChange(update);
  watcher.onDidCreate(update);
  watcher.onDidDelete(update);
  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(SECTION)) {
        update();
      }
      if (event.affectsConfiguration(`${SECTION}.programPath`)) {
        provider.showAll();
        overview.askAgain();
      }
    }),
    vscode.window.onDidChangeWindowState(() => {
      for (const panel of provider.open.keys()) {
        provider.tellActive(panel);
      }
    }),
    vscode.commands.registerCommand('scPreview.refresh', () => provider.refreshActive()),
    // The explorer gives the file under the mouse, and all selected files. The overview gives the design of the tile.
    vscode.commands.registerCommand('scPreview.open', (uri, selected) => {
      const files = uri.webviewSection ? [uri.file] : (selected && selected.length ? selected : [uri]).map((one) => one.fsPath);
      files.filter((file) => path.extname(file) === '.sc').forEach(openInSolidCraft);
    }),
    // The explorer gives a folder. A preview gives its design, for all designs of the workspace that it is in. A design
    // outside the workspace has the designs in its own folder.
    vscode.commands.registerCommand('scPreview.designs', (uri) => {
      if (!uri || !uri.fsPath) {
        overview.show(null);
      } else if (path.extname(uri.fsPath) !== '.sc') {
        overview.show(uri);
      } else {
        overview.show(vscode.workspace.getWorkspaceFolder(uri) ? null : vscode.Uri.file(path.dirname(uri.fsPath)));
      }
    }),
    // VS Code gives the tab of an overview back after the window was loaded again.
    vscode.window.registerWebviewPanelSerializer('scPreview.designs', {
      deserializeWebviewPanel: async (panel, state) => overview.restore(panel, state),
    }),
    vscode.window.registerCustomEditorProvider('scPreview.viewer', provider, {
      supportsMultipleEditorsPerDocument: true,
      webviewOptions: { retainContextWhenHidden: true },
    })
  );
}

function deactivate() {}

module.exports = { findCli, findApp, activate, deactivate, drawnPicture, exportedModel, page, drawOtherViews, forget, keptName };
