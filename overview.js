// Draws the overview of the designs inside its tab: the groups with their tiles, the list of folders and the search field.
(() => {
  const vscode = acquireVsCodeApi();
  const byId = (id) => document.getElementById(id);
  const search = byId('search');
  // The pictures so far, by file. A design without a picture has null.
  const pictures = new Map();
  let groups = [];
  let folders = [];
  // The place on the disk of the folder that the user chose, or null for all designs. Its path can change with the designs.
  // VS Code gives back what keep() stored, after the window was loaded again.
  const kept = vscode.getState();
  let chosen = kept ? kept.chosen : null;
  let tiles = new Map();

  const element = (tag, name, text) => {
    const made = document.createElement(tag);
    if (name) {
      made.className = name;
    }
    if (text) {
      made.textContent = text;
    }
    return made;
  };

  const inView = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (isIntersecting) {
        inView.unobserve(target);
        vscode.postMessage({ need: target.dataset.file });
      }
    }
  }, { rootMargin: '300px' });

  function showPicture(file) {
    const tile = tiles.get(file);
    if (!tile) {
      return;
    }
    const place = tile.querySelector('.picture');
    const picture = pictures.get(file);
    if (picture) {
      const image = element('img');
      image.alt = '';
      image.src = picture;
      place.replaceChildren(image);
    } else {
      place.textContent = 'No picture';
    }
  }

  function makeTile({ file, title, folder }) {
    const tile = element('button', 'tile');
    tile.dataset.file = file;
    tile.title = file;
    // VS Code reads this for the right-click menu.
    tile.dataset.vscodeContext = JSON.stringify({ webviewSection: 'design', file, preventDefaultContextMenuItems: true });
    tile.append(element('span', 'picture'), element('span', 'title', title));
    if (folder) {
      tile.append(element('span', 'folder', folder));
    }
    tile.addEventListener('click', () => vscode.postMessage({ show: file }));
    return tile;
  }

  /** Asks for the picture of a design again, when its tile is in view. */
  function forget(file) {
    pictures.delete(file);
    const tile = tiles.get(file);
    if (tile) {
      inView.unobserve(tile);
      inView.observe(tile);
    }
  }

  const inside = (place, folder) => place === folder || place.startsWith(`${folder}/`);

  function icon(line) {
    const made = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    made.setAttribute('viewBox', '0 0 16 16');
    shape.setAttribute('d', line);
    made.append(shape);
    return made;
  }
  const label = ({ name, count }) =>
    [icon('M1.5 12.5v-9H6l1.5 2h7v7z'), element('span', 'name', name), element('span', 'number', String(count))];

  /** The folder whose designs are shown. That is the first one, with all designs, until the user chooses another. */
  const current = () => folders.find((one) => one.place === chosen) || folders[0];

  function choose(folder) {
    chosen = folder === folders[0] ? null : folder.place;
    openList(false);
    byId('folder').focus();
    drawFolders();
    filter();
    window.scrollTo(0, 0);
  }

  function openList(open) {
    byId('folders').hidden = !open;
    byId('folder').setAttribute('aria-expanded', String(open));
    if (open) {
      byId('folders').querySelector('[aria-selected=true]').focus();
    }
  }

  function drawFolders() {
    byId('chooser').hidden = folders.length < 2;
    if (!folders.length) {
      return;
    }
    byId('folder').replaceChildren(...label(current()), icon('M4 6l4 4 4-4'));
    byId('folders').replaceChildren(...folders.map((folder) => {
      const row = element('div');
      row.append(...label(folder));
      row.title = folder.path;
      row.dataset.place = folder.place;
      row.tabIndex = -1;
      row.style.paddingLeft = `${6 + folder.level * 16}px`;
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(folder.level + 1));
      row.setAttribute('aria-selected', String(folder === current()));
      row.addEventListener('click', () => choose(folder));
      return row;
    }));
  }

  /**
   * The path of a group, in which each folder can be chosen, and its number of designs. The first folder is left out, because
   * all designs are in it.
   */
  function heading(place, count) {
    const names = place.split('/');
    const first = names.length > 1 ? 1 : 0;
    return [...names.flatMap((name, i) => {
      if (i < first) {
        return [];
      }
      const button = element('button', '', name);
      button.title = `Show the designs in ${name}`;
      button.addEventListener('click', () => choose(folders.find((one) => one.path === names.slice(0, i + 1).join('/'))));
      return i > first ? ['/', button] : [button];
    }), element('span', 'number', String(count))];
  }

  function draw() {
    inView.disconnect();
    tiles = new Map();
    byId('groups').replaceChildren(...groups.map(({ designs }) => {
      const section = element('section');
      const grid = element('div', 'tiles');
      for (const design of designs) {
        const tile = makeTile(design);
        tiles.set(design.file, tile);
        grid.append(tile);
        if (pictures.has(design.file)) {
          showPicture(design.file);
        } else {
          inView.observe(tile);
        }
      }
      section.append(element('h2'), grid);
      return section;
    }));
    if (!folders.some((one) => one.place === chosen)) {
      chosen = null;
    }
    // An open list stays open, at the same folder.
    const open = !byId('folders').hidden;
    const { place } = document.activeElement.dataset;
    openList(false);
    drawFolders();
    if (open && folders.length > 1) {
      openList(true);
      const row = [...byId('folders').children].find((one) => one.dataset.place === place);
      if (row) {
        row.focus();
      }
    }
    filter();
  }

  /** Stores what the tab shows, for when VS Code loads the window again. */
  const keep = () => vscode.setState({ folder: document.body.dataset.folder, chosen, search: search.value });

  /** Shows the designs in the chosen folder whose name or folder has every word of the search field. */
  function filter() {
    keep();
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const folder = folders.length ? current().path : '';
    const found = [];
    for (const design of groups.flatMap((group) => group.designs)) {
      // The shared folder is left out, because every design is in it.
      const text = `${design.path.slice(folders[0].path.length)} ${design.title}`.toLowerCase();
      const fits = inside(design.path, folder) && words.every((word) => text.includes(word));
      tiles.get(design.file).hidden = !fits;
      if (fits) {
        found.push(design);
      }
    }
    [...byId('groups').children].forEach((section, i) => {
      // A chosen folder can be deeper than the group that it is in.
      const place = inside(folder, groups[i].path) ? folder : groups[i].path;
      section.hidden = !groups[i].designs.some((design) => found.includes(design));
      section.querySelector('h2').replaceChildren(...heading(place, found.filter((design) => inside(design.path, place)).length));
    });
    byId('count').textContent = found.length === 1 ? '1 design' : `${found.length} designs`;
    byId('none').hidden = found.length > 0;
    byId('none').textContent = tiles.size ? 'No design has this name.' : 'There are no SolidCraft designs here.';
  }

  byId('folder').addEventListener('click', () => openList(byId('folders').hidden));
  byId('chooser').addEventListener('focusout', ({ relatedTarget }) => {
    if (!byId('chooser').contains(relatedTarget)) {
      openList(false);
    }
  });
  byId('chooser').addEventListener('keydown', (event) => {
    const rows = [...byId('folders').children];
    const at = rows.indexOf(document.activeElement);
    const open = !byId('folders').hidden;
    if (event.key === 'Escape' && open) {
      openList(false);
      byId('folder').focus();
    } else if (event.key === 'ArrowDown' && !open) {
      openList(true);
    } else if (at >= 0 && ['Enter', ' '].includes(event.key)) {
      rows[at].click();
    } else if (at >= 0 && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
      rows[Math.min(Math.max(to, 0), rows.length - 1)].focus();
    } else {
      return;
    }
    event.preventDefault();
  });
  search.addEventListener('input', filter);
  window.addEventListener('message', ({ data }) => {
    if (data.groups) {
      ({ groups, folders } = data);
      draw();
    } else if (data.changed) {
      forget(data.changed);
    } else if (data.again) {
      [...pictures.keys()].filter((file) => !pictures.get(file)).forEach(forget);
    } else if (data.file) {
      pictures.set(data.file, data.picture);
      showPicture(data.file);
    }
  });
  if (kept) {
    search.value = kept.search;
  } else {
    keep();
    search.focus();
  }
  vscode.postMessage({ ready: true });
})();
