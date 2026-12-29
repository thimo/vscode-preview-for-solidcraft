// Works out the controls of the preview from the settings of SolidCraft and those of VS Code. This file does not read
// files or draw, so that the extension, the tab and the tests can all use it.
const ScControls = (() => {
  const LEFT = 0;
  const MIDDLE = 1;
  const RIGHT = 2;
  const BUTTONS = { left: LEFT, middle: MIDDLE, right: RIGHT };
  const on = (button, keys, does, more) => ({ button, keys, does, ...more });

  // The mouse mappings of SolidCraft that need one button with keys, from NAV_PRESETS in prefs_navigation.rs. The first
  // line that fits is used. `ctrl` is also the Command key. `reverseZoom`, `rightTurns` and `doubleClick` are what
  // SolidCraft sets when the user chooses the mapping there.
  const MAPPINGS = {
    fusion: {
      drag: [on(MIDDLE, ['shift', 'ctrl'], 'zoom'), on(MIDDLE, ['shift'], 'turn'), on(MIDDLE, [], 'move'), on(RIGHT, [], 'turn')],
      twoFingersShift: 'turn',
    },
    'right-drag-orbit': {
      drag: [on(RIGHT, ['ctrl'], 'move'), on(RIGHT, [], 'turn'), on(MIDDLE, [], 'move')],
    },
    solidworks: {
      drag: [on(MIDDLE, ['ctrl'], 'move'), on(MIDDLE, ['shift'], 'zoom'), on(MIDDLE, [], 'turn'), on(RIGHT, [], 'turn')],
      reverseZoom: true,
      rightTurns: false,
      doubleClick: 'fit',
    },
    creo: {
      drag: [on(MIDDLE, ['ctrl'], 'zoom'), on(MIDDLE, ['shift'], 'move'), on(MIDDLE, [], 'turn')],
      reverseDragZoom: true,
    },
    inventor: {
      drag: [on(MIDDLE, ['shift'], 'turn'), on(MIDDLE, ['ctrl'], 'zoom'), on(MIDDLE, [], 'move'), on(RIGHT, [], 'turn')],
    },
    alias: {
      drag: [
        on(LEFT, ['shift', 'alt'], 'turn'), on(MIDDLE, ['shift', 'alt'], 'move'), on(RIGHT, ['shift', 'alt'], 'zoom'),
        on(MIDDLE, ['ctrl'], 'zoom'), on(MIDDLE, [], 'move'), on(RIGHT, [], 'turn'),
      ],
    },
    maya: {
      drag: [
        on(LEFT, ['alt'], 'turn'), on(MIDDLE, ['alt'], 'move'), on(RIGHT, ['alt'], 'zoom', { sideways: true }),
        on(MIDDLE, [], 'move'),
      ],
    },
    blender: {
      drag: [on(MIDDLE, ['shift'], 'move'), on(MIDDLE, ['ctrl'], 'zoom'), on(MIDDLE, [], 'turn')],
      twoFingers: 'turn',
    },
    tinkercad: {
      drag: [on(RIGHT, ['shift'], 'move'), on(RIGHT, [], 'turn'), on(MIDDLE, [], 'move')],
    },
    openscad: {
      drag: [
        on(LEFT, [], 'turn'), on(RIGHT, ['shift'], 'zoom'), on(MIDDLE, ['shift'], 'zoom'), on(RIGHT, [], 'move'),
        on(MIDDLE, [], 'move'),
      ],
    },
    'freecad-gesture': {
      drag: [on(LEFT, [], 'turn'), on(RIGHT, [], 'move')],
      twoFingers: 'zoom',
      twoFingersShift: 'zoom',
    },
    hfss: {
      drag: [on(LEFT, ['shift', 'alt'], 'zoom'), on(LEFT, ['alt'], 'move')],
    },
  };

  // What SolidCraft uses for a name that is not in its file.
  const DEFAULTS = {
    nav: 'fusion', nav_button_map: {}, free_orbit: false, right_drag_orbits: true, zoom_to_cursor: true, zoom_reverse: false,
    wheel_zoom_speed: 1, smooth_wheel_zoom: true, trackpad_pan: true, trackpad_zoom_modifier: 'off', pan_reverse_x: false,
    pan_reverse_y: false, orbit_reverse: false, look_at_anim: true, look_at_speed: 1, middle_double_click: 'home',
    space_mouse_enabled: true, space_mouse_speed: 1, space_mouse_reverse: Array(6).fill(false), space_mouse_axis_speed: Array(6).fill(1),
    space_mouse_axis_source: [0, 1, 2, 3, 4, 5], space_mouse_motion: 'object', space_mouse_horizon_lock: false,
  };
  // What the preview uses when SolidCraft's file cannot be read.
  const WITHOUT_FILE = { ...DEFAULTS, free_orbit: true };
  const ANIMATE_SPEED = 2; // A change of view goes twice as fast as in SolidCraft.

  const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
  const isSpeed = (value) => typeof value === 'number' && value >= 0.25 && value <= 4;
  const own = (object, key) => (Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined);

  /** The text of the quoted string that starts at `at` in a RON file. */
  function quoted(text, at) {
    const raw = /^r(#*)"/.exec(text.slice(at, at + 20));
    if (raw) {
      const start = at + raw[0].length;
      return text.slice(start, text.indexOf('"' + raw[1], start));
    }
    const found = /"((?:[^"\\]|\\[^])*)"/y;
    found.lastIndex = at;
    const SHORT = { n: '\n', r: '\r', t: '\t', 0: '\0' };
    return found.exec(text)[1].replace(/\\(?:u\{([0-9a-fA-F]+)\}|x([0-9a-fA-F]{2})|([^]))/g, (_all, code, byte, one) =>
      (one ? own(SHORT, one) || one : String.fromCodePoint(parseInt(code || byte, 16))));
  }

  /** The navigation settings in the text of SolidCraft's app.ron. A text that cannot be read gives those of Fusion. */
  function readPrefs(text) {
    try {
      const key = /"solidcraft\.prefs"\s*:\s*/.exec(text);
      const saved = JSON.parse(quoted(text, key.index + key[0].length)).preferences;
      if (!isObject(saved)) {
        return WITHOUT_FILE;
      }
      const prefs = { ...DEFAULTS };
      for (const name of Object.keys(DEFAULTS)) {
        const value = own(saved, name);
        if (typeof value === typeof DEFAULTS[name] && isObject(value) === isObject(DEFAULTS[name])
          && Array.isArray(value) === Array.isArray(DEFAULTS[name])) {
          prefs[name] = value;
        }
      }
      return prefs;
    } catch (_) {
      return WITHOUT_FILE;
    }
  }

  /** The drag that a text such as `shift+orbit` stands for, or null when it is not one. */
  function ownDrag(button, text) {
    const match = /^((?:(?:shift|ctrl|alt)\+)*)(orbit|pan|zoom|none)$/.exec(text);
    return match && on(button, match[1].split('+').filter(Boolean), { orbit: 'turn', pan: 'move', zoom: 'zoom', none: null }[match[2]]);
  }

  /**
   * What SolidCraft's settings do with the six movements of the cap of a 3D mouse: movement `source[k]` drives axis `k`,
   * `times[k]` as far. `plain` tells that this changes nothing.
   */
  function capFrom(prefs) {
    const within = (value, low, high) => (typeof value === 'number' ? Math.max(low, Math.min(high, value)) : 1);
    const all = [0, 1, 2, 3, 4, 5];
    const chosen = prefs.space_mouse_axis_source;
    const source = chosen.length === 6 && all.every((k) => chosen.includes(k)) ? chosen : all;
    const speed = within(prefs.space_mouse_speed, 0.1, 5) * (prefs.space_mouse_motion === 'target_camera' ? -1 : 1);
    const times = all.map((k) => speed * within(prefs.space_mouse_axis_speed[k], 0, 3) * (prefs.space_mouse_reverse[k] === true ? -1 : 1));
    return {
      on: prefs.space_mouse_enabled,
      upright: prefs.space_mouse_horizon_lock,
      source,
      times,
      plain: all.every((k) => source[k] === k && times[k] === 1),
    };
  }

  /**
   * The controls for the navigation settings `prefs` of SolidCraft, with the VS Code settings `chosen` before them.
   * A setting that is absent or not valid follows SolidCraft.
   */
  function resolve(prefs = WITHOUT_FILE, chosen = {}) {
    const picked = own(MAPPINGS, chosen.controls);
    const known = own(MAPPINGS, prefs.nav);
    const mapping = picked || known || MAPPINGS.fusion;
    // A mapping chosen in VS Code brings its own buttons and wheel direction, as when it is chosen in SolidCraft.
    const rightTurns = known && !picked ? prefs.right_drag_orbits : mapping.rightTurns !== false;
    let drag = mapping.drag.filter((line) => rightTurns || line.button !== RIGHT || line.does !== 'turn');
    if (!picked) {
      for (const [name, button] of Object.entries(BUTTONS)) {
        const line = ownDrag(button, own(prefs.nav_button_map, name));
        if (line) {
          drag = [...drag.filter((one) => one.button !== button), line];
        }
      }
    }
    // SolidCraft selects with the left button. There is nothing to select here, so a free left button turns the model.
    if (!drag.some((line) => line.button === LEFT && !line.keys.length)) {
      drag = [...drag, on(LEFT, [], 'turn')];
    }
    const twoFingers = prefs.trackpad_pan ? mapping.twoFingers || 'move' : 'zoom';
    const twoFingersShift = prefs.trackpad_pan ? mapping.twoFingersShift || 'move' : 'zoom';
    const doubleClick = (picked && picked.doubleClick) || prefs.middle_double_click;
    const either = (value, yes, no, follow) => (value === yes ? true : value === no ? false : follow);
    return {
      drag,
      freeTurn: either(chosen.orbit, 'free', 'fixed', prefs.free_orbit),
      scrolling: ['wheel', 'trackpad'].includes(chosen.scrolling) ? chosen.scrolling : 'automatic',
      twoFingers,
      twoFingersShift,
      scrollZoomKey: prefs.trackpad_zoom_modifier,
      reverseMoveX: prefs.pan_reverse_x,
      reverseMoveY: prefs.pan_reverse_y,
      reverseTwoFingerTurn: prefs.orbit_reverse,
      wheelZoomSpeed: [chosen.zoomSpeed, prefs.wheel_zoom_speed].find(isSpeed) || 1,
      smoothWheel: prefs.smooth_wheel_zoom,
      reverseZoom: either(chosen.reverseZoom, 'on', 'off', picked ? !!picked.reverseZoom : prefs.zoom_reverse),
      reverseDragZoom: !!mapping.reverseDragZoom,
      zoomToPointer: either(chosen.zoomTo, 'pointer', 'middle', prefs.zoom_to_cursor),
      animate: either(chosen.animation, 'on', 'off', prefs.look_at_anim),
      animateSpeed: ANIMATE_SPEED * (isSpeed(prefs.look_at_speed) ? prefs.look_at_speed : 1),
      cap: capFrom(prefs),
      middleDoubleClick: ['fit', 'off'].includes(doubleClick) ? doubleClick : 'home',
    };
  }

  /** The line of `drag` for this button with the keys of `event`, or undefined when the drag does nothing. */
  function dragLine(drag, button, event) {
    const held = { shift: event.shiftKey, ctrl: event.ctrlKey || event.metaKey, alt: event.altKey };
    const line = drag.find((one) => one.button === button && one.keys.every((key) => held[key]));
    return line && line.does ? line : undefined;
  }

  return { MAPPINGS, readPrefs, resolve, dragLine };
})();
if (typeof module !== 'undefined') {
  module.exports = ScControls;
}
