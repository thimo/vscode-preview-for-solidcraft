# CLAUDE.md: Preview for SolidCraft

@README.md

- Replies, documents, code and commit messages are in English.
- The SolidCraft source is in `../../solidcraft`. Read it to copy behaviour, and do not change it from here.
- Raise the version in `package.json` with every change that is installed. Then run `npm run package`, install the `.vsix` and
  commit. Describe a change that a user notices under `## Unreleased` in `CHANGELOG.md`.
- `RELEASING.md` describes a release. Do not release, publish or tag without being asked.
- VS Code loads a new version after "Developer: Reload Window".

## Code

It is plain JavaScript, without a build step and without dependencies.

| File | Contents |
|---|---|
| `extension.js` | The editor that VS Code opens for a `.sc` file. It finds and starts SolidCraft, and keeps the exported files |
| `camera.js` | Turns, snaps and glides the camera of the 3D model |
| `axes.js` | Draws the axis widget and handles clicks and drags on it |
| `controls.js` | Works out the controls from the settings of SolidCraft and VS Code |
| `glb.js` | Reads the GLB file, and works out the middle, the size and the edge lines of the model |
| `viewer.js` | Draws the 3D model inside the tab |
| `spacemouse.js` | Connects the tab to the software of 3Dconnexion, so that a 3D mouse moves the model |
| `designs.js` | The overview: finds the designs, leaves out those that git ignores, and puts them in groups |
| `overview.js` | Draws the tiles of the overview inside its tab, and filters them |
| `icons/` | The icon of the button that shows the overview, for light and dark themes |
| `sczip.js` | Reads one entry from the zip archive that a `.sc` file is |

- The tab first shows the small stored picture, and then a sharp picture that `solidcraft-cli` draws. The visible bodies are
  exported as a GLB file in the meantime.
- Pictures and models are kept in the storage folder that VS Code gives the extension, for the newest version of each design.
  Files that were not used for a month are removed when the extension starts, but not when SolidCraft is not found.
- The messages of the 3Dconnexion server in `test/spacemouse.js` follow a recording from version 1.5.0 on a Mac. A matrix has
  the directions and the place of the camera in its columns.
- The edge lines are worked out from the mesh, so a smooth transition between two faces has no line.
- A change of view goes twice as fast as in SolidCraft.
- `.vscodeignore` keeps files out of the package. The screenshot is left out too, because the Marketplace and VS Code show the
  one on GitHub.

## Testing

- Run `npm test` to run all quick tests. The stand-ins that the tests share are in `test/support/`.
- Run `node test/camera.js` after a change to `camera.js`, and `node test/controls.js` after a change to `controls.js` or to
  the settings in `package.json`.
- Run `npm run test:window` after a change to `extension.js`, `designs.js` or to a script of a tab. It opens the design of
  `test/sample/` in a separate VS Code that does not show its window, and uses the mouse there. It needs a Mac with SolidCraft
  and takes about a minute. Run `SHOW=1 npm run test:window` to watch it.
- Test in a real VS Code window. A separate web page does not have the styles that VS Code adds to a tab, and it missed a
  fault for that reason. Do not start a web server for a test.
- Start a separate window with its own settings in the background:
  `open -g -n -a "Visual Studio Code" --args --user-data-dir <temporary folder> --extensions-dir <temporary folder>
  --extensionDevelopmentPath=<this folder> --disable-workspace-trust --disable-backgrounding-occluded-windows
  --disable-renderer-backgrounding --hidden-window --extensionTestsPath=<this folder>/test/window/stay-open.js
  --new-window <folder with .sc files>`. Without `--hidden-window`, macOS can switch to another desktop.
  Close only that window afterwards.
