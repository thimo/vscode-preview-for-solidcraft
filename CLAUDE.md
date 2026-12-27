# CLAUDE.md: Preview for SolidCraft

@README.md

- Replies, documents, code and commit messages are in English.
- The SolidCraft source is in `../solidcraft`. Read it to copy behaviour, and do not change it from here.
- Raise the version in `package.json` and `README.md` with every change that is installed. Then build, install and commit.
- VS Code loads a new version after "Developer: Reload Window".

## Testing

- Run `node --test test/*.js` to run all tests. The stand-ins that the tests share are in `test/support/`.
- Run `node test/camera.js` after a change to `camera.js`, and `node test/controls.js` after a change to `controls.js` or to
  the settings in `package.json`.
- Run `node test/window/run.js` after a change to `extension.js`, `viewer.js` or `axes.js`. It opens the design of
  `test/sample/` in a separate VS Code window in the background, uses the mouse there, and closes the window. It needs a
  Mac with SolidCraft and takes about 35 seconds.
- Test in a real VS Code window. A separate web page does not have the styles that VS Code adds to a tab, and it missed a
  fault for that reason. Do not start a web server for a test.
- Start a separate window with its own settings in the background:
  `open -g -n -a "Visual Studio Code" --args --user-data-dir <temporary folder> --extensions-dir <temporary folder>
  --extensionDevelopmentPath=<this folder> --disable-workspace-trust --disable-backgrounding-occluded-windows
  --disable-renderer-backgrounding --new-window <folder with .sc files>`.
  Close only that window afterwards.
