const assert = require('assert');
const { MAPPINGS, readPrefs, resolve, dragLine } = require('../controls.js');
const { contributes } = require('../package.json');

const [L, M, R] = [0, 1, 2];
const does = (controls, button, keys = '') => {
  const event = { shiftKey: keys.includes('s'), ctrlKey: keys.includes('c'), altKey: keys.includes('a') };
  const line = dragLine(controls.drag, button, event);
  return line ? line.does : 'nothing';
};
const ron = (prefs) => `{\n    "window": "(x: 1)",\n    "solidcraft.prefs": ${JSON.stringify(JSON.stringify({ dark: true, preferences: prefs }))},\n}`;
const follow = (prefs, chosen) => resolve(readPrefs(ron(prefs)), chosen);

// Each mapping: the button, the keys (s = Shift, c = Ctrl, a = Alt) and what the drag does.
const EXPECTED = {
  fusion: [[M, 'sc', 'zoom'], [M, 's', 'turn'], [M, '', 'move'], [R, '', 'turn'], [R, 's', 'turn'], [L, '', 'turn']],
  'right-drag-orbit': [[R, 'c', 'move'], [R, '', 'turn'], [M, '', 'move'], [L, '', 'turn']],
  solidworks: [[M, 'c', 'move'], [M, 's', 'zoom'], [M, '', 'turn'], [R, '', 'nothing'], [L, '', 'turn']],
  creo: [[M, 'c', 'zoom'], [M, 's', 'move'], [M, '', 'turn'], [R, '', 'nothing'], [L, '', 'turn']],
  inventor: [[M, 's', 'turn'], [M, 'c', 'zoom'], [M, '', 'move'], [R, '', 'turn'], [L, '', 'turn']],
  alias: [[L, 'sa', 'turn'], [M, 'sa', 'move'], [R, 'sa', 'zoom'], [M, 'c', 'zoom'], [M, '', 'move'], [R, '', 'turn'], [L, '', 'turn']],
  maya: [[L, 'a', 'turn'], [M, 'a', 'move'], [R, 'a', 'zoom'], [M, '', 'move'], [R, '', 'nothing'], [L, '', 'turn']],
  blender: [[M, 's', 'move'], [M, 'c', 'zoom'], [M, '', 'turn'], [R, '', 'nothing'], [L, '', 'turn']],
  tinkercad: [[R, 's', 'move'], [R, '', 'turn'], [M, '', 'move'], [L, '', 'turn']],
  openscad: [[L, '', 'turn'], [R, 's', 'zoom'], [M, 's', 'zoom'], [R, '', 'move'], [M, '', 'move']],
  'freecad-gesture': [[L, '', 'turn'], [R, '', 'move'], [M, '', 'nothing']],
  hfss: [[L, 'sa', 'zoom'], [L, 'a', 'move'], [L, '', 'turn'], [M, '', 'nothing'], [R, '', 'nothing']],
};
assert.deepStrictEqual(Object.keys(EXPECTED).sort(), Object.keys(MAPPINGS).sort());
for (const [name, lines] of Object.entries(EXPECTED)) {
  for (const [button, keys, expected] of lines) {
    assert.strictEqual(does(resolve(undefined, { controls: name }), button, keys), expected, `${name} ${button} ${keys}`);
  }
}

// Fusion with free orbit, and a file that is missing, damaged or changed, give the controls of version 0.7.0.
const before = {
  drag: [
    { button: M, keys: ['shift', 'ctrl'], does: 'zoom' }, { button: M, keys: ['shift'], does: 'turn' },
    { button: M, keys: [], does: 'move' }, { button: R, keys: [], does: 'turn' }, { button: L, keys: [], does: 'turn' },
  ],
  freeTurn: true, scrolling: 'automatic', twoFingers: 'move', twoFingersShift: 'turn', scrollZoomKey: 'off',
  reverseMoveX: false, reverseMoveY: false, reverseTwoFingerTurn: false, wheelZoomSpeed: 1, smoothWheel: true,
  reverseZoom: false, reverseDragZoom: false, zoomToPointer: true, animate: true, animateSpeed: 2, middleDoubleClick: 'home',
  cap: { on: true, upright: false, source: [0, 1, 2, 3, 4, 5], times: [1, 1, 1, 1, 1, 1], plain: true },
};
assert.deepStrictEqual(follow({ nav: 'fusion', free_orbit: true, nav_button_map: {}, look_at_speed: 1 }), before);
for (const text of [undefined, '', '{', '{"solidcraft.prefs": 3}', '{"solidcraft.prefs": "{broken"}', '{"solidcraft.prefs": "{}"}',
  '{"solidcraft.prefs": "null"}', ron(7), ron([])]) {
  assert.deepStrictEqual(resolve(readPrefs(text)), before, String(text));
}
const odd = follow({ nav: 'later', free_orbit: 'yes', nav_button_map: [], look_at_speed: 900, wheel_zoom_speed: null, right_drag_orbits: false });
assert.deepStrictEqual(odd, { ...before, freeTurn: false });
assert.deepStrictEqual(follow({ nav: 'constructor', free_orbit: true }), before);

// The settings of the 3D mouse.
const capOf = (prefs) => follow(prefs).cap;
assert.deepStrictEqual(capOf({ space_mouse_enabled: false, space_mouse_horizon_lock: true }), { ...before.cap, on: false, upright: true });
assert.deepStrictEqual(capOf({ space_mouse_speed: 2, space_mouse_axis_speed: [1, 0.5, 1, 1, 0, 9], space_mouse_reverse: [false, true, false, false, false, false] }),
  { ...before.cap, times: [2, -1, 2, 2, 0, 6], plain: false });
assert.deepStrictEqual(capOf({ space_mouse_motion: 'target_camera' }), { ...before.cap, times: [-1, -1, -1, -1, -1, -1], plain: false });
assert.deepStrictEqual(capOf({ space_mouse_axis_source: [0, 2, 1, 3, 4, 5] }), { ...before.cap, source: [0, 2, 1, 3, 4, 5], plain: false });
assert.strictEqual(capOf({ space_mouse_speed: 90 }).times[0], 5);
for (const value of [null, 7, 'x', {}, [], [1, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5, 0]]) {
  assert.deepStrictEqual(capOf({ space_mouse_axis_source: value, space_mouse_axis_speed: value === null || !Array.isArray(value) ? value : [],
    space_mouse_reverse: Array.isArray(value) ? [] : value }), before.cap, JSON.stringify(value));
}

// The ways in which a RON file can write the same text.
const inside = '{"preferences":{"nav":"blender","note":"it\'s \\\\ é"}}';
for (const text of [inside.replace(/[\\"']/g, '\\$&').replace('é', '\\u{e9}'), null]) {
  const written = text === null ? `r#"${inside}"#` : `"${text}"`;
  assert.strictEqual(readPrefs(`{"solidcraft.prefs": ${written}}`).nav, 'blender', written);
}

// The short codes in a quoted RON text.
assert.strictEqual(readPrefs('{"solidcraft.prefs": "{\\n\\t\\"preferences\\": {\\"n\\x61v\\": \\"maya\\"}}"}').nav, 'maya');

// A speed outside the range that SolidCraft offers counts as not set.
for (const speed of [0, 0.2, 4.5, 900, -1]) {
  assert.strictEqual(follow({ wheel_zoom_speed: speed }).wheelZoomSpeed, 1, String(speed));
  assert.strictEqual(follow({ wheel_zoom_speed: 3 }, { zoomSpeed: speed }).wheelZoomSpeed, 3, String(speed));
  assert.strictEqual(follow({ look_at_speed: speed }).animateSpeed, 2, String(speed));
}
assert.deepStrictEqual([0.25, 4].map((speed) => follow({ wheel_zoom_speed: speed }).wheelZoomSpeed), [0.25, 4]);

// Buttons that the user has set differently in SolidCraft.
const mine = follow({ nav: 'solidworks', right_drag_orbits: true, nav_button_map: { middle: 'shift+orbit', left: 'none', extra1: 'pan', right: 'jump' } });
assert.deepStrictEqual([does(mine, M), does(mine, M, 's'), does(mine, L), does(mine, R)], ['nothing', 'turn', 'nothing', 'turn']);
assert.strictEqual(does(follow({ nav: 'fusion', right_drag_orbits: false }), R), 'nothing');

// A setting in VS Code goes before the one in SolidCraft.
const other = { nav: 'fusion', nav_button_map: { left: 'none' }, zoom_reverse: true, wheel_zoom_speed: 3, zoom_to_cursor: false, look_at_anim: false, look_at_speed: 0.5 };
const followed = follow(other, { controls: 'follow', zoomSpeed: null });
assert.deepStrictEqual([followed.reverseZoom, followed.wheelZoomSpeed, followed.zoomToPointer, followed.animate, followed.animateSpeed, followed.freeTurn],
  [true, 3, false, false, 1, false]);
const chosen = follow(other, { controls: 'solidworks', orbit: 'free', scrolling: 'trackpad', zoomSpeed: 0.5, reverseZoom: 'off', zoomTo: 'pointer', animation: 'on' });
assert.deepStrictEqual([chosen.reverseZoom, chosen.wheelZoomSpeed, chosen.zoomToPointer, chosen.animate, chosen.freeTurn, chosen.scrolling, chosen.middleDoubleClick, does(chosen, L)],
  [false, 0.5, true, true, true, 'trackpad', 'fit', 'turn']);
assert.strictEqual(follow(other, { controls: 'solidworks' }).reverseZoom, true);
assert.strictEqual(follow(other, { controls: 'inventor' }).reverseZoom, false);

// Two fingers over the trackpad.
const fingers = (c) => [c.twoFingers, c.twoFingersShift];
assert.deepStrictEqual(fingers(follow({ nav: 'blender' })), ['turn', 'move']);
assert.deepStrictEqual(fingers(follow({ nav: 'inventor' })), ['move', 'move']);
assert.deepStrictEqual(fingers(follow({ nav: 'freecad-gesture' })), ['zoom', 'zoom']);
assert.deepStrictEqual(fingers(follow({ nav: 'fusion', trackpad_pan: false })), ['zoom', 'zoom']);

// Every mapping can be chosen in the settings of VS Code.
const settings = contributes.configuration.properties;
const offered = settings['previewForSolidcraft.controls'];
assert.deepStrictEqual(offered.enum, ['follow', ...Object.keys(MAPPINGS)]);
for (const one of Object.values(settings).filter((setting) => setting.enum)) {
  assert(one.enum.includes(one.default));
  assert.strictEqual(one.enumItemLabels.length, one.enum.length);
}
assert.strictEqual(offered.enumDescriptions.length, offered.enum.length);
console.log('controls tests pass');
