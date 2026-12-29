# Preview for SolidCraft

Opens a [SolidCraft](https://solidcraft.io) design (`.sc`) in VS Code as a 3D model that you can turn, move and zoom.

![An exploded coffee machine in the preview, with the axis widget and the buttons at the top right](media/screenshot.png)

This extension is unofficial. It is not made or supported by the makers of SolidCraft.

## What it does

- Click a `.sc` file in the explorer. The small picture that SolidCraft stores in the design is there at once, and the 3D model
  follows when SolidCraft has exported it.
- The mouse and the trackpad work as in your own SolidCraft, because the preview follows its navigation settings.
- A 3D mouse of 3Dconnexion moves, turns and zooms the model.
- The preview loads the design again after every save, and the model keeps its position.
- "Open in SolidCraft" opens the design in the app. It is a button in the preview, and a choice in the right-click menu of
  the explorer.

- The overview shows all designs with their pictures, in groups per folder. You can choose a folder, and search by name.

To see a design as text, use "Reopen Editor With" in VS Code.

## Overview of all designs

| Start | What it shows |
|---|---|
| Click the button in the title bar of a preview | All designs in the workspace |
| Run "Show SolidCraft Designs" from the Command Palette | All designs in the workspace |
| Right-click a folder in the explorer, and choose "Show SolidCraft Designs" | The designs in that folder and below it |

A click on a design opens its preview, and a right-click offers "Open in SolidCraft". The pictures are those that SolidCraft
stores in the designs. SolidCraft draws a picture for a design that has none.

The list before the search field shows only the designs of one folder. A click on a folder name in a heading does the same.
"Show all folders" brings the other designs back.

The button after the search field sets the order: by folder, last changed first, or by name. The last two show one list without
headings. "Last changed" is the time of the file on your computer, so a new copy from git has the time at which you made it.

Designs that git ignores are left out, unless you choose the ignored folder itself. A folder with only one design is not in the
list and has no heading. Its design is with those of the folder above it.

## What you need

SolidCraft has to be installed on the same computer, because its program `solidcraft-cli` exports the 3D model. The preview looks
for that program in these places, in this order:

1. The setting `previewForSolidcraft.programPath`
2. The environment variable `SOLIDCRAFT_CLI`
3. `/Applications/SolidCraft.app` on a Mac
4. `%ProgramFiles%\SolidCraft` and `%LOCALAPPDATA%\Programs\SolidCraft` on Windows
5. The folders of the `PATH`
6. `~/.local/bin`

Without SolidCraft, the preview shows the 3D model that it kept from an earlier time, as long as the design has not changed. When
there is none, it shows the small stored picture. While SolidCraft is installed, a model that you have not opened for a
month is removed.

## Controls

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

The model turns around its middle while the tab shows that point, and else around the middle of the tab. The left button turns the
model when the mapping does not use it.

### 3D mouse

A 3D mouse of 3Dconnexion works when the software of 3Dconnexion is installed and running. It moves the preview in the active
tab while VS Code is the active program, and you do not have to click in the tab first. The movements come
from the software of 3Dconnexion, with its own settings and its own turning point. On top of that, the preview follows these
settings on the page "3D mouse" of SolidCraft: the switch that turns it on, the speeds, Invert, the movement for each axis, the
motion model, and the level horizon. A level horizon also stops the model from turning over the top.

With a fixed vertical axis, the 3D mouse does not tilt the model to the side either. The preview has no functions for the buttons
of the device.

## Settings

The preview follows the navigation settings of SolidCraft, and uses the controls above when it cannot read them. A setting in
VS Code goes before the one in SolidCraft, and a change applies to the open previews at once.

| Setting | What it sets | Choices |
|---|---|---|
| `previewForSolidcraft.controls` | What each mouse button does | Follow SolidCraft, Fusion, Onshape, SolidWorks, Creo, Inventor, Alias, Maya, Blender, Tinkercad, OpenSCAD, FreeCAD Gesture or HFSS |
| `previewForSolidcraft.orbit` | Whether the model can turn over the top | Follow SolidCraft, free, or a fixed vertical axis, which SolidCraft calls Turntable |
| `previewForSolidcraft.scrolling` | Whether scrolling works as a mouse wheel or as two fingers on a trackpad | Automatic, mouse wheel or trackpad |
| `previewForSolidcraft.zoomSpeed` | How fast the mouse wheel zooms | 0.25 to 4, or empty to follow SolidCraft |
| `previewForSolidcraft.reverseZoom` | The direction of zooming | Follow SolidCraft, on or off |
| `previewForSolidcraft.zoomTo` | The point that stays in place while you zoom | Follow SolidCraft, the pointer or the middle of the tab |
| `previewForSolidcraft.animation` | Whether a change of view is animated | Follow SolidCraft, on or off |
| `previewForSolidcraft.programPath` | The path of `solidcraft-cli` | Empty to search for it |

A mapping that you choose in VS Code brings its own wheel direction, as in SolidCraft.

## Test status

| System | Status |
|---|---|
| Mac | Tested with macOS 27.0.1, VS Code 1.151.1 and SolidCraft 0.74.0 |
| Windows | Not tested. The code for it is written, and automatic tests imitate the system |
| Linux | Not tested. The code for it is written, and automatic tests imitate the system |

Does something not work on Windows or Linux? Please [open an issue](https://github.com/thimo/vscode-preview-for-solidcraft/issues).

## Known limits

- Automatic scrolling recognises a trackpad on a Mac only. Set `previewForSolidcraft.scrolling` to Trackpad on another computer.
- The mappings CATIA, NX and FreeCAD use two mouse buttons at once, and Touchpad uses no button. The preview uses Fusion for them.
- FreeCAD Gesture has no tilting with two buttons, and a middle click does not set the turning point.
- The side buttons of a mouse do nothing.
- The turning point is always the one described under Controls, also when SolidCraft is set to the origin or the pointer.
- A design with scan data can take minutes to export the first time.
- A design that SolidCraft cannot export stays a picture, with the reason above it. The axis widget and the house button then
  switch between drawn pictures.

## Install from the source

The extension is not on the VS Code Marketplace yet. To build it, you need [Node.js](https://nodejs.org) and
[vsce](https://github.com/microsoft/vscode-vsce):

```sh
npm run package
code --install-extension preview-for-solidcraft-<version>.vsix
```

## Licence

The code is under the [MIT License](LICENSE). The SolidCraft name and logo are not covered by it, and neither are the icons in
`icons/` that are drawn from the logo. They belong to the SolidCraft maintainers and are under
[their brand licence](https://github.com/tangency-labs/solidcraft/blob/main/LICENSE-BRAND).
