# Preview for SolidCraft

A VS Code extension. It is unofficial, and it is not made or supported by the makers of SolidCraft.

The code is under the [MIT License](LICENSE). The SolidCraft name and logo are not covered by it. They belong to the SolidCraft
maintainers and are under [their brand licence](https://github.com/tangency-labs/solidcraft/blob/main/LICENSE-BRAND).

Opens a SolidCraft design file (`.sc`) in VS Code as a 3D model. The tab first shows the small picture that SolidCraft
stores in the file at every save, and then a sharp picture. SolidCraft's command line program exports the visible bodies
as a GLB file in the meantime, and the 3D model replaces the picture when that file is ready.

![An exploded coffee machine in the preview, with the axis widget and the buttons at the top right](media/screenshot.png)

These are the controls with the Fusion mouse mapping and free orbit:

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

The preview follows the navigation settings of your own SolidCraft. It uses the controls above when it cannot read them.
A change of view goes twice as fast as in SolidCraft. The model turns around its middle while the tab shows that
point, and else around the middle of the tab. The left button turns the model when the mapping does not use it.

A setting in VS Code goes before the one in SolidCraft, and a change applies to the open previews at once:

| Setting | What it sets | Choices |
|---|---|---|
| `previewForSolidcraft.controls` | What each mouse button does | Follow SolidCraft, Fusion, Onshape, SolidWorks, Creo, Inventor, Alias, Maya, Blender, Tinkercad, OpenSCAD, FreeCAD Gesture or HFSS |
| `previewForSolidcraft.orbit` | Whether the model can turn over the top | Follow SolidCraft, free, or a fixed vertical axis |
| `previewForSolidcraft.scrolling` | Whether scrolling works as a mouse wheel or as two fingers on a trackpad | Automatic, mouse wheel or trackpad |
| `previewForSolidcraft.zoomSpeed` | How fast the mouse wheel zooms | 0.25 to 4, or empty to follow SolidCraft |
| `previewForSolidcraft.reverseZoom` | The direction of zooming | Follow SolidCraft, on or off |
| `previewForSolidcraft.zoomTo` | The point that stays in place while you zoom | Follow SolidCraft, the pointer or the middle of the tab |
| `previewForSolidcraft.animation` | Whether a change of view is animated | Follow SolidCraft, on or off |
| `previewForSolidcraft.programPath` | The path of `solidcraft-cli` | Empty to search for it |

A mapping that you choose in VS Code brings its own wheel direction, as in SolidCraft. Automatic scrolling recognises a
trackpad on a Mac only.

These parts of SolidCraft's navigation are left out:

- The mappings CATIA, NX and FreeCAD use two mouse buttons at once, and Touchpad uses no button. The preview uses Fusion for them.
- The side buttons of a mouse do nothing.
- FreeCAD Gesture has no tilting with two buttons, and a middle click does not set the turning point.
- The model always turns around the point described above, also when SolidCraft is set to the origin or the pointer.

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
| `controls.js` | Works out the controls from the settings of SolidCraft and VS Code |
| `glb.js` | Reads the GLB file, and works out the middle, the size and the edge lines of the model |
| `viewer.js` | Draws the 3D model inside the tab |
| `sczip.js` | Reads one entry from the zip archive that a `.sc` file is |
| `build.py` | Packs the folder into a `.vsix` file |

Build and install:

```sh
python3 build.py
code --install-extension preview-for-solidcraft-0.8.4.vsix --force
```

The preview updates when SolidCraft saves the file again, and the model keeps its position. To see the file as text, use "Reopen Editor With" in
VS Code.

The button "Open in SolidCraft" opens the design in the app. The same choice is in the right-click menu of a `.sc` file in the
explorer. It opens the app that the command line program belongs to, and else the program that is set for `.sc` files.
This is only tested on a Mac.

The command line program is looked for in this order: the setting `programPath`, the environment variable `SOLIDCRAFT_CLI`,
`/Applications/SolidCraft.app` on a Mac, `Program Files\SolidCraft` and `%LOCALAPPDATA%\Programs\SolidCraft` on Windows, the
folders of the `PATH`, and then `~/.local/bin`. Only the Mac location is tested.

Without SolidCraft, the preview shows the 3D model that it kept from an earlier time, as long as the design has not changed.
When there is none, it shows the small stored picture and tells how to get the 3D model.
