# Releasing

How to release Preview for SolidCraft.

## Before the first release

These steps are needed once, in this order:

1. The SolidCraft maintainers approve the use of their name and logo:
   <https://github.com/tangency-labs/solidcraft/issues/42242>. Put a link to their answer in the README.
2. Make `media/icon.svg` and `media/icon.png`, and add `"icon": "media/icon.png"` to `package.json`. The release script stops
   without an icon.
3. In the README, replace "Install from the source" by the badges and the link to the Marketplace.

## Versions

- **Patch** `0.x.y`: repairs
- **Minor** `0.y.0`: new commands, settings or controls
- **Major** `x.0.0`: changes that break something, such as a setting with another name

## During development

Press <kbd>F5</kbd> in this folder. A second VS Code window opens with the extension from the source. Run "Developer: Reload
Window" there after a change.

## Setup on a new computer

- `npm install -g @vscode/vsce`
- `vsce login thimo`, or the environment variable `VSCE_PAT`, with a
  [personal access token](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#get-a-personal-access-token)
  for the Marketplace
- `gh auth login`
- `brew install librsvg`, which gives `rsvg-convert` for the icon

## Release

Describe the changes under `## Unreleased` in `CHANGELOG.md`. The script stops when that part is missing or empty. Then run:

```sh
npm run release -- 1.0.0
```

Update the versions under "Test status" in the README first. The script does these steps:

1. It checks the repository and the icon, and runs all tests, including the one in a real VS Code window.
2. It raises the version, puts the date in the changelog, commits, tags and builds the `.vsix`.
3. It waits while you try that `.vsix`. This is the last moment to stop without a trace outside this computer.
4. It publishes on the Marketplace, pushes the commit and the tag, and makes the GitHub release with the `.vsix`.

| Option | What it does |
|---|---|
| `--dry-run` | Prints the commands and runs none of them |
| `--skip-smoke-test` | Does not wait in step 3 |
| `--no-marketplace` | Does not publish on the Marketplace |

## Undo a release

Before step 4, on this computer only:

```sh
git tag -d v1.0.0
git reset --hard HEAD~1
trash preview-for-solidcraft-1.0.0.vsix
```

After step 4, publish a new version with the repair. A version on the Marketplace cannot be replaced.

## Icon

`media/icon.svg` is the source. Make the image again after every change, because the script compares the two:

```sh
rsvg-convert -w 1024 -h 1024 media/icon.svg -o media/icon.png
```
