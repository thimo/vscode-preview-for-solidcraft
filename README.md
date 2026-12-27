# Preview for SolidCraft

A VS Code extension. It is unofficial, and it is not made or supported by the makers of SolidCraft.

Opens a SolidCraft design file (`.sc`) in VS Code as a 3D model. The tab first shows the small picture that SolidCraft
stores in the file at every save, and then a sharp picture. SolidCraft's command line program exports the visible bodies
as a GLB file in the meantime, and the 3D model replaces the picture when that file is ready.

| Control | What it does |
|---|---|
| Drag with the right or the left mouse button, drag with the middle button and Shift, or slide two fingers over the trackpad with Shift | Turns the model, also over the top |
| Drag with the right or the left mouse button and Shift | Turns the model from one straight or diagonal view to the next |
| Slide two fingers over the trackpad, or drag with the middle mouse button | Moves the model |
| Pinch, or turn the mouse wheel | Zooms in on the place under the mouse |
| Drag with the middle mouse button, Shift and Ctrl | Zooms in on the middle of the tab |
| Double-click with the middle mouse button | Shows the Iso view |
| Click a tip of the axis widget | Shows the model from that side and fits it in the tab. A second click shows the other side |
| Drag the axis widget | Turns the model |
| House button | Shows the Iso view and fits the model in the tab |
| Half-turn button | Turns the model half a turn |
| Refresh button | Exports the design again |
| Button with the SolidCraft logo | Opens the design in SolidCraft |

The controls copy SolidCraft with its Fusion mouse mapping and free orbit on: the same directions, speeds and turning point.
A change of view goes twice as fast as in SolidCraft. The controls are in the table `CONTROLS` in `viewer.js`. The model turns around its middle while the tab shows that
point, and else around the middle of the tab. In SolidCraft the left button selects, and here it turns the model.

The picture stays when a design cannot be exported, with the reason above it. The axis widget and the house button
then switch between drawn pictures. The edge lines are worked out from the mesh, so a smooth transition between two faces has no line.

Pictures and models are kept outside the repository, in the storage folder that VS Code gives the extension. Pictures
are kept per saved version, and of the 3D models only the newest per design. A design with scan data can take minutes to
export the first time.

| File | Contents |
|---|---|
| `extension.js` | The editor that VS Code opens for a `.sc` file |
| `camera.js` | Turns, snaps and glides the camera of the 3D model |
| `axes.js` | Draws the axis widget and handles clicks and drags on it |
| `viewer.js` | Reads the GLB file and draws the 3D model inside the tab |
| `sczip.js` | Reads one entry from the zip archive that a `.sc` file is |
| `build.py` | Packs the folder into a `.vsix` file |

Build and install:

```sh
python3 build.py
code --install-extension preview-for-solidcraft-0.7.0.vsix --force
```

The preview updates when SolidCraft saves the file again, and the model keeps its position. To see the file as text, use "Reopen Editor With" in
VS Code.

The button "Open in SolidCraft" opens the design in the app. On a Mac this is the app that the command line program
belongs to. On Windows and Linux it is the program that is set for `.sc` files, which is not tested.

The command line program is looked for in this order: the path in the environment variable `SOLIDCRAFT_CLI`,
`/Applications/SolidCraft.app` on a Mac, `Program Files\SolidCraft` on Windows, and then the folders of the `PATH`.
Only the Mac location is tested. When the program is not found, the preview shows the small stored picture and no 3D model.
