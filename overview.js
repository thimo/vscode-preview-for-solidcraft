// Draws the overview of the designs inside its tab: the groups with their tiles, the list of folders and the search field.
(() => {
  const vscode = acquireVsCodeApi();
  const byId = (id) => document.getElementById(id);
  const search = byId('search');
  // The pictures so far, by file. A design without a picture has null.
  const pictures = new Map();
  // The designs per folder, and the groups that are shown. Those are the same, or one group with all designs.
  let byFolder = [];
  let groups = [];
  let folders = [];
  // The place on the disk of the folder that the user chose, or null for all designs. Its path can change with the designs.
  // VS Code gives back what keep() stored, after the window was loaded again.
  const kept = vscode.getState();
  let chosen = kept ? kept.chosen : null;
  const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
  const named = (a, b) => byName(a.title, b.title) || byName(a.path, b.path);
  /** The orders that the user can choose. An order with a `compare` gives one list over all folders. */
  const orders = {
    folder: { label: 'By folder' },
    changed: { label: 'Last changed first', compare: (a, b) => b.time - a.time || named(a, b) },
    name: { label: 'By name', compare: named },
  };
  let order = kept && orders[kept.order] ? kept.order : 'folder';
  let tiles = new Map();
  let later;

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

  /**
   * Lets the button `button` open and close the list `list`, with the mouse and the keyboard. Returns the function that opens it
   * or closes it.
   */
  function dropdown(button, list) {
    const open = (wanted) => {
      list.hidden = !wanted;
      button.setAttribute('aria-expanded', String(wanted));
      if (wanted) {
        // In a narrow tab, the list moves to the left to stay inside it.
        const { left } = button.getBoundingClientRect();
        list.style.left = `${Math.max(8 - left, Math.min(0, document.body.clientWidth - 8 - left - list.offsetWidth))}px`;
        list.querySelector('[aria-selected=true], [aria-checked=true]').focus();
      }
    };
    const both = button.parentElement;
    button.addEventListener('click', () => open(list.hidden));
    both.addEventListener('focusout', ({ relatedTarget }) => {
      if (!both.contains(relatedTarget)) {
        open(false);
      }
    });
    both.addEventListener('keydown', (event) => {
      const rows = [...list.children];
      const at = rows.indexOf(document.activeElement);
      if (event.key === 'Escape' && !list.hidden) {
        open(false);
        button.focus();
      } else if (event.key === 'ArrowDown' && list.hidden) {
        open(true);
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
    return open;
  }
  const openFolders = dropdown(byId('folder'), byId('folders'));
  const openOrders = dropdown(byId('sort'), byId('orders'));

  function drawOrders() {
    byId('orders').replaceChildren(...Object.entries(orders).map(([key, one]) => {
      const row = element('div');
      row.append(icon('M3 8.5l3 3 7-7.5'), element('span', '', one.label));
      row.tabIndex = -1;
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(key === order));
      row.addEventListener('click', () => {
        order = key;
        openOrders(false);
        byId('sort').focus();
        drawOrders();
        draw();
        window.scrollTo(0, 0);
      });
      return row;
    }));
  }

  /** All designs in one group, in the order that the user chose. Each has its folder, because there are no headings. */
  function inOneList() {
    const top = folders[0].path;
    return [{ path: top, designs: byFolder.flatMap((group) => group.designs).sort(orders[order].compare).map((design) => {
      const names = design.path.slice(top.length + 1).split('/');
      // The last folder is left out when the name of the design starts with it, as in the groups.
      const same = design.title.toLowerCase().startsWith(names.at(-1).toLowerCase());
      return { ...design, folder: (same ? names.slice(0, -1) : names).join('/') };
    }) }];
  }

  function choose(folder) {
    chosen = folder === folders[0] ? null : folder.place;
    openFolders(false);
    byId('folder').focus();
    drawFolders();
    filter();
    window.scrollTo(0, 0);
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

  /** Draws the one list again when the time of a design has changed its order. */
  function sortAgain() {
    const files = (all) => all.flatMap((group) => group.designs).map((design) => design.file).join('\n');
    if (orders[order].compare && files(inOneList()) !== files(groups)) {
      draw();
    }
  }

  function draw() {
    const { file: focused } = document.activeElement.dataset;
    groups = orders[order].compare && folders.length ? inOneList() : byFolder;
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
    if (tiles.has(focused)) {
      tiles.get(focused).focus({ preventScroll: true });
    }
    if (!folders.some((one) => one.place === chosen)) {
      chosen = null;
    }
    // An open list stays open, at the same folder.
    const open = !byId('folders').hidden;
    const { place } = document.activeElement.dataset;
    openFolders(false);
    drawFolders();
    if (open && folders.length > 1) {
      openFolders(true);
      const row = [...byId('folders').children].find((one) => one.dataset.place === place);
      if (row) {
        row.focus();
      }
    }
    filter();
  }

  /** Stores what the tab shows, for when VS Code loads the window again. */
  const keep = () => vscode.setState({ folder: document.body.dataset.folder, chosen, order, search: search.value });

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
      section.querySelector('h2').hidden = !!orders[order].compare;
      section.querySelector('h2').replaceChildren(...heading(place, found.filter((design) => inside(design.path, place)).length));
    });
    byId('count').textContent = found.length === 1 ? '1 design' : `${found.length} designs`;
    byId('all').hidden = chosen === null;
    byId('none').hidden = found.length > 0;
    byId('none').textContent = tiles.size ? 'No design has this name.' : 'There are no SolidCraft designs here.';
  }

  byId('all').addEventListener('click', () => choose(folders[0]));
  search.addEventListener('input', filter);
  window.addEventListener('message', ({ data }) => {
    if (data.groups) {
      ({ groups: byFolder, folders } = data);
      draw();
    } else if (data.changed) {
      const design = byFolder.flatMap((group) => group.designs).find((one) => one.file === data.changed);
      if (design) {
        design.time = data.time;
        if (order === 'changed') {
          // Many designs can change at once, for example when git changes to another branch.
          clearTimeout(later);
          later = setTimeout(sortAgain, 200);
        }
      }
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
  drawOrders();
  vscode.postMessage({ ready: true });
})();
