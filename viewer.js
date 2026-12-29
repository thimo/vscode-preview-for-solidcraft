// Runs inside the preview tab. Shows the still picture until the 3D model is there, and then draws the model with WebGL.
(function () {
  const vscode = acquireVsCodeApi();
  const byId = (id) => document.getElementById(id);
  const canvas = byId('model');
  let picture = byId('picture');
  const stage = picture.parentElement;
  const note = byId('note');
  const loading = byId('loading');
  const turnAround = byId('around');

  const RAD = Math.PI / 180;
  const ISO_PITCH = Math.asin(1 / Math.sqrt(3));
  // Where the camera stands: the turn around the vertical axis, with 0 at the front, and the height above the horizon.
  const VIEWS = {
    iso: [45 * RAD, ISO_PITCH], front: [0, 0], back: [180 * RAD, 0], left: [-90 * RAD, 0], right: [90 * RAD, 0],
    top: [0, 90 * RAD], bottom: [0, -90 * RAD],
  };
  // The controls. The extension sends those that follow from the settings, and controls.js explains them.
  let controls = ScControls.resolve();

  let pictureTurn = 0;
  let parts = null; // The bodies of the model, or null while the still picture is shown.
  let radius = 1;
  let glState = null;
  // The part of the tab that a fitted model fills. The pictures are fitted the same way, so the size stays when the model
  // replaces them.
  const FILL = 0.9;
  let camera = { ...ScCamera.level(...VIEWS.iso), target: [0, 0, 0], w: 1, h: 1 };
  let middle = [0, 0, 0]; // The middle of the model in the design. The model is drawn around its own middle.
  let size = [1, 1, 1]; // Half the length, width and height of the model.
  let fitted = true; // The whole model is fitted in the tab, and has not been moved, turned or zoomed since.
  let gliding = null;
  let pivot = null; // The point that the current drag turns around.
  let loose = null; // The directions of a drag with Shift before they snap to a straight view.
  let wheelLeft = 0; // Wheel zoom that is still to be done.
  let wheelAt = [0, 0];
  let fingers = null; // The current movement of two fingers over the trackpad.
  let dragging = null;
  let loadTurn = 0;
  let lastView = 'iso';

  // --- Drawing -----------------------------------------------------------------------------------------------------

  const VERTEX = `#version 300 es
    uniform mat3 turn; uniform vec4 frame; uniform float depth;
    in vec3 point; in vec3 normal; out vec3 facing;
    void main() {
      vec3 p = turn * point;
      facing = turn * normal;
      gl_Position = vec4(p.xy * frame.xy + frame.zw, -p.z * depth, 1.0);
    }`;
  const FRAGMENT = `#version 300 es
    precision highp float;
    uniform vec4 color; uniform bool plain; in vec3 facing; out vec4 result;
    void main() {
      vec3 c = color.rgb;
      if (!plain) {
        vec3 n = normalize(facing);
        if (n.z < 0.0) n = -n;
        float light = 0.28 + 0.72 * max(dot(n, normalize(vec3(-0.15, 0.75, 0.65))), 0.0);
        c = pow(c * light, vec3(1.0 / 2.2));
      }
      result = vec4(c * color.a, color.a);
    }`;

  function startGl() {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
    if (!gl) {
      throw new Error('This computer cannot draw 3D in VS Code.');
    }
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, 'point');
    gl.bindAttribLocation(program, 1, 'normal');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error('The 3D model could not be drawn: ' + gl.getProgramInfoLog(program));
    }
    const uniform = {};
    for (const name of ['turn', 'frame', 'depth', 'color', 'plain']) {
      uniform[name] = gl.getUniformLocation(program, name);
    }
    return { gl, program, uniform, buffers: [] };
  }

  function buffer(target, data) {
    const { gl, buffers } = glState;
    const made = gl.createBuffer();
    buffers.push(made);
    gl.bindBuffer(target, made);
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }

  function uploadSurface(part) {
    const { gl } = glState;
    part.surface = gl.createVertexArray();
    gl.bindVertexArray(part.surface);
    [part.points, part.normals].forEach((data, slot) => {
      buffer(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 3, gl.FLOAT, false, 0, 0);
    });
    buffer(gl.ELEMENT_ARRAY_BUFFER, part.indices);
    gl.bindVertexArray(null);
  }

  function uploadLines(part) {
    const { gl } = glState;
    part.outline = gl.createVertexArray();
    gl.bindVertexArray(part.outline);
    buffer(gl.ARRAY_BUFFER, part.lines);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  function release(bodies) {
    const { gl, buffers } = glState;
    for (const part of bodies || []) {
      gl.deleteVertexArray(part.surface);
      gl.deleteVertexArray(part.outline || null);
    }
    buffers.splice(0).forEach((made) => gl.deleteBuffer(made));
  }

  /** Pixels on screen per unit of the model. */
  const scale = () => Math.min(canvas.clientWidth / 2 / camera.w, canvas.clientHeight / 2 / camera.h) * FILL;

  /** The camera that looks along the directions `d` with the outline of the model fitted in the tab. */
  function fittedCamera(d) {
    const [low, high] = [[Infinity, Infinity], [-Infinity, -Infinity]];
    const [r, u] = [d.r, d.u];
    for (const { points } of parts) {
      for (let i = 0; i < points.length; i += 3) {
        const [x, y, z] = [points[i], points[i + 1], points[i + 2]];
        const right = r[0] * x + r[1] * y + r[2] * z;
        const up = u[0] * x + u[1] * y + u[2] * z;
        low[0] = Math.min(low[0], right);
        high[0] = Math.max(high[0], right);
        low[1] = Math.min(low[1], up);
        high[1] = Math.max(high[1], up);
      }
    }
    const half = (k) => Math.max((high[k] - low[k]) / 2, radius * 1e-3);
    const at = (k) => (low[k] + high[k]) / 2;
    return { r, u, b: d.b, target: ScCamera.add(r.map((n) => n * at(0)), u, at(1)), w: half(0), h: half(1) };
  }

  /** Puts the picture in the tab with the drawn part at the size and place that the model gets. */
  function framePicture() {
    const [width, height] = [picture.naturalWidth, picture.naturalHeight];
    if (!width || !stage.clientWidth) {
      return;
    }
    if (!picture.box) {
      const small = document.createElement('canvas');
      const by = Math.min(1, 600 / width);
      small.width = Math.round(width * by);
      small.height = Math.round(height * by);
      const paper = small.getContext('2d', { willReadFrequently: true });
      paper.drawImage(picture, 0, 0, small.width, small.height);
      const { data } = paper.getImageData(0, 0, small.width, small.height);
      const box = [small.width, small.height, -1, -1];
      for (let y = 0; y < small.height; y++) {
        for (let x = 0; x < small.width; x++) {
          if (data[(y * small.width + x) * 4 + 3] > 40) {
            box[0] = Math.min(box[0], x);
            box[1] = Math.min(box[1], y);
            box[2] = Math.max(box[2], x + 1);
            box[3] = Math.max(box[3], y + 1);
          }
        }
      }
      picture.box = box[2] < 0 ? [0, 0, width, height] : box.map((n) => n / by);
    }
    const [x0, y0, x1, y1] = picture.box;
    const by = Math.min(stage.clientWidth / (x1 - x0), stage.clientHeight / (y1 - y0)) * FILL;
    picture.style.width = `${width * by}px`;
    picture.style.height = `${height * by}px`;
    picture.style.left = `${stage.clientWidth / 2 - ((x0 + x1) / 2) * by}px`;
    picture.style.top = `${stage.clientHeight / 2 - ((y0 + y1) / 2) * by}px`;
  }

  /** Replaces the picture when the new one is ready to be drawn, so that it never shows at another place first. */
  async function showPicture(address) {
    const mine = ++pictureTurn;
    const next = new Image();
    next.id = picture.id;
    next.alt = picture.alt;
    next.src = address;
    try {
      await next.decode();
    } catch (_) {
      return;
    }
    if (mine === pictureTurn) {
      next.hidden = !!parts;
      picture.replaceWith(next);
      picture = next;
      framePicture();
    }
  }

  function draw() {
    if (!parts || !glState || !canvas.clientWidth || !canvas.clientHeight) {
      return;
    }
    const { gl, program, uniform } = glState;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const pixels = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(width * pixels), Math.round(height * pixels)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const { r, u, b, target } = camera;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(program);
    // The rows are the right, the up and the towards-the-viewer direction. WebGL takes the numbers per column.
    gl.uniformMatrix3fv(uniform.turn, false, [r[0], u[0], b[0], r[1], u[1], b[1], r[2], u[2], b[2]]);
    const s = scale();
    gl.uniform4f(uniform.frame, (2 * s) / width, (2 * s) / height, (-2 * s * ScCamera.dot(target, r)) / width,
      (-2 * s * ScCamera.dot(target, u)) / height);
    gl.uniform1f(uniform.depth, 0.99 / radius);

    const surfaces = (clear) => {
      for (const part of parts) {
        if (part.color[3] < 1 === clear) {
          gl.uniform4fv(uniform.color, part.color);
          gl.bindVertexArray(part.surface);
          gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_INT, 0);
        }
      }
    };
    // The surfaces are drawn a little further away, so that the lines on them stay visible.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1, 1);
    gl.uniform1i(uniform.plain, 0);
    gl.disable(gl.BLEND);
    surfaces(false);
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    // Where a see-through body stands on a solid one, two faces are in the same place. The solid one is shown there, as in
    // SolidCraft, because the other one is drawn further away.
    gl.polygonOffset(2, 16);
    surfaces(true);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.uniform1i(uniform.plain, 1);
    gl.uniform4f(uniform.color, 0.14, 0.16, 0.2, 0.85);
    for (const part of parts) {
      if (part.outline) {
        gl.bindVertexArray(part.outline);
        gl.drawArrays(gl.LINES, 0, part.lines.length / 3);
      }
    }
    gl.bindVertexArray(null);
  }

  let frame = 0;
  let before = 0;
  function step(now) {
    frame = 0;
    const seconds = before ? Math.min(now - before, 100) / 1000 : 1 / 60;
    before = now;
    if (gliding) {
      gliding.start = gliding.start || now;
      const passed = ((now - gliding.start) / 1000) * controls.animateSpeed;
      camera = gliding.at(passed);
      gliding = passed < gliding.seconds ? gliding : null;
    }
    if (wheelLeft) {
      // Nine tenths of the zoom is done after a tenth of a second.
      const all = !controls.smoothWheel || Math.abs(wheelLeft) < 1;
      const part = all ? wheelLeft : wheelLeft * (1 - 0.1 ** (seconds / 0.1));
      wheelLeft -= part;
      zoomBy(wheelFactor(part), wheelAt);
    }
    draw();
    axes.draw(camera);
    if (parts && (gliding || wheelLeft)) {
      redraw();
    } else {
      before = 0;
    }
  }
  function redraw() {
    if (!frame) {
      frame = requestAnimationFrame(step);
    }
  }

  // --- The controls -------------------------------------------------------------------------------------------------

  /** Brings the camera to `to`, in a quarter of a second, or longer for a large turn. */
  function glideTo(to) {
    wheelLeft = 0;
    if (controls.animate && parts) {
      gliding = ScCamera.glide(camera, to);
    } else {
      camera = to;
    }
    redraw();
  }

  function endGlide() {
    if (gliding) {
      camera = gliding.to;
      gliding = null;
    }
  }

  function setMode(is3d) {
    canvas.hidden = !is3d;
    turnAround.hidden = !is3d;
    picture.hidden = is3d || !picture.src;
  }

  /** Looks along the directions `d` with the whole model in the tab. */
  function look(d) {
    pivot = null;
    if (parts) {
      glideTo(fittedCamera(d));
    } else {
      camera = { ...camera, ...d };
      axes.draw(camera);
    }
    fitted = true;
  }

  /** Shows the view with this name. Without a 3D model the extension draws a picture of it. */
  function showView(name) {
    lastView = name;
    look(ScCamera.level(...VIEWS[name]));
    vscode.postMessage({ view: name, still: !parts });
  }

  const axes = ScAxes.make(byId('axes'), {
    /** Looks at the model from the side of the tip, or from the other side when the camera is already there. */
    tip(way) {
      const now = gliding ? gliding.to : camera;
      const from = ScCamera.dot(now.b, way) > 0.9999 ? way.map((n) => -n) : way;
      const name = Object.keys(VIEWS).find((view) => ScCamera.dot(ScCamera.level(...VIEWS[view]).b, from) > 0.9999);
      showView(name);
      if (parts && from[2]) {
        // From above and below, the square view closest to how the model lies now is used.
        const heading = Math.round(ScCamera.anglesOf(now)[0] / (90 * RAD)) * 90 * RAD;
        look(ScCamera.level(heading, VIEWS[name][1]));
      }
    },
    dragStart() {
      pivot = null;
      loose = null;
      wheelLeft = 0;
      dragging = { button: -1 };
    },
    drag(dx, dy, event) {
      if (parts) {
        turn(dx, dy, event.shiftKey);
      }
    },
    dragEnd() {
      pivot = null;
      loose = null;
      dragging = null;
    },
  });
  byId('home').addEventListener('click', () => showView('iso'));
  turnAround.addEventListener('click', () => {
    endGlide();
    const d = ScCamera.turned(camera, camera.u, Math.PI);
    glideTo(ScCamera.around(camera, d, choosePivot()));
    fitted = false;
  });
  byId('again').addEventListener('click', () => vscode.postMessage({ again: true }));
  byId('path').addEventListener('click', (event) => {
    event.preventDefault();
    vscode.postMessage({ settings: true });
  });
  byId('open').addEventListener('click', () => vscode.postMessage({ open: true }));

  /** The place of the mouse, in pixels from the middle of the tab, to the right and up. */
  function place(event) {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left - box.width / 2, box.top + box.height / 2 - event.clientY];
  }

  /** Moves the model by `dx` pixels to the right and `dy` down. */
  function move(dx, dy) {
    endGlide();
    pivot = null;
    fitted = false;
    const s = scale();
    camera.target = ScCamera.add(ScCamera.add(camera.target, camera.r, -dx / s), camera.u, dy / s);
    redraw();
  }

  /** Makes the model `factor` times as large. The point at `at` stays where it is. */
  function zoomBy(factor, at) {
    endGlide();
    pivot = null;
    fitted = false;
    const by = Math.max(radius * 1e-4, Math.min(radius * 1e4, camera.h / factor)) / camera.h;
    const s = scale();
    camera.target = ScCamera.add(ScCamera.add(camera.target, camera.r, (at[0] / s) * (1 - by)), camera.u, (at[1] / s) * (1 - by));
    camera.w *= by;
    camera.h *= by;
    redraw();
  }

  /** 1, or -1 when the user zooms in the other direction. */
  const zoomSign = () => (controls.reverseZoom ? -1 : 1);

  /** How many times as large the model gets when the wheel turns `points` forward. */
  const wheelFactor = (points) => Math.exp(points * 0.0015 * controls.wheelZoomSpeed * zoomSign());

  /** The place that stays where it is while the wheel or the trackpad zooms. */
  const zoomPlace = (event) => (controls.zoomToPointer ? place(event) : [0, 0]);

  /** How far towards the viewer the surface that is drawn at the point `place` lies from it, or null without one. */
  function depthAt(place) {
    const { r, u, b } = camera;
    const [r0, u0, b0] = [r, u, b].map((d) => ScCamera.dot(d, place));
    let nearest = null;
    for (const { points, indices } of parts) {
      const at = (d, i, from) => d[0] * points[i] + d[1] * points[i + 1] + d[2] * points[i + 2] - from;
      for (let t = 0; t < indices.length; t += 3) {
        const [i, j, k] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
        const [xi, xj, xk] = [at(r, i, r0), at(r, j, r0), at(r, k, r0)];
        const [yi, yj, yk] = [at(u, i, u0), at(u, j, u0), at(u, k, u0)];
        const [a, c, e] = [xj * yk - xk * yj, xk * yi - xi * yk, xi * yj - xj * yi];
        const area = a + c + e;
        if (area && a / area >= 0 && c / area >= 0 && e / area >= 0) {
          const depth = (a * at(b, i, b0) + c * at(b, j, b0) + e * at(b, k, b0)) / area;
          nearest = nearest === null ? depth : Math.max(nearest, depth);
        }
      }
    }
    return nearest;
  }

  /** The point to turn around: the middle of the model while the tab shows it, and else the middle of the tab. */
  function choosePivot() {
    const s = scale();
    const [x, y] = [ScCamera.dot(camera.target, camera.r) * s, ScCamera.dot(camera.target, camera.u) * s];
    if (Math.abs(x) <= canvas.clientWidth / 2 && Math.abs(y) <= canvas.clientHeight / 2) {
      return [0, 0, 0];
    }
    // After zooming and moving, the target can lie far before or behind what is on screen. A small turn would then
    // throw the model out of the tab, so the target goes to the depth of the model first.
    if (camera.target.some((n, k) => Math.abs(n) > size[k] * 1.001)) {
      const surface = depthAt(camera.target);
      if (surface !== null) {
        const centre = -ScCamera.dot(camera.target, camera.b);
        const deep = ScCamera.add(camera.target, camera.b, centre);
        const inside = deep.every((n, k) => Math.abs(n) <= size[k]);
        const near = Math.abs(centre - surface) <= canvas.clientHeight / 2 / s;
        camera.target = inside && near ? deep : ScCamera.add(camera.target, camera.b, surface);
      }
    }
    return camera.target;
  }

  /** Turns the model as far as a drag of `dx` and `dy` pixels. With `snap` it goes from one straight view to the next. */
  function turn(dx, dy, snap) {
    if (gliding) {
      // A drag takes over from where the glide is.
      gliding = null;
    }
    pivot = pivot || choosePivot();
    fitted = false;
    const d = ScCamera.dragged(loose || camera, dx, dy, controls.freeTurn);
    camera = ScCamera.around(camera, snap ? ScCamera.snapped(d, loose && camera) : d, pivot);
    loose = snap ? d : null;
    redraw();
  }

  /** Brings a tilted model upright when it can only turn around the vertical axis. */
  function standUp() {
    const now = gliding ? gliding.to : camera;
    if (parts && !controls.freeTurn && !ScCamera.isLevel(now)) {
      endGlide();
      const d = ScCamera.dragged(camera, 0, 0, false);
      glideTo(ScCamera.around(camera, d, choosePivot()));
      pivot = null;
      loose = null;
      fitted = false;
    }
  }

  let middleClick = null; // The last click with the middle button.

  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  // Without this, Windows starts its own scrolling on a press of the middle button.
  canvas.addEventListener('mousedown', (event) => event.button === 1 && event.preventDefault());
  canvas.addEventListener('pointerdown', (event) => {
    const line = ScControls.dragLine(controls.drag, event.button, event);
    // The middle button is always followed, because a double-click with it can change the view.
    if (!line && event.button !== 1) {
      return;
    }
    dragging = { x: event.clientX, y: event.clientY, button: event.button, line, far: 0 };
    pivot = null;
    loose = null;
    wheelLeft = 0;
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.toggle('held', !!line);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragging) {
      return;
    }
    const [dx, dy] = [event.clientX - dragging.x, event.clientY - dragging.y];
    if (!dx && !dy) {
      return;
    }
    dragging.x = event.clientX;
    dragging.y = event.clientY;
    dragging.far += Math.hypot(dx, dy);
    const { line } = dragging;
    if (!line) {
      return;
    }
    if (line.does === 'move') {
      move(dx, dy);
    } else if (line.does === 'zoom') {
      const far = (line.sideways ? dx : -dy) * (controls.reverseDragZoom ? -1 : 1);
      zoomBy(Math.exp(far * 0.01 * zoomSign()), [0, 0]);
    } else {
      // Shift snaps, unless Shift is what makes this button turn the model.
      turn(dx, dy, event.shiftKey && !line.keys.includes('shift'));
    }
  });
  const letGo = (event) => {
    if (dragging && dragging.button === 1 && dragging.far < 6 && event.type === 'pointerup') {
      const last = middleClick;
      middleClick = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      if (last && event.timeStamp - last.time < 300 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 6) {
        middleClick = null;
        if (controls.middleDoubleClick === 'home') {
          showView('iso');
        } else if (controls.middleDoubleClick === 'fit') {
          const { r, u, b } = gliding ? gliding.to : camera;
          look({ r, u, b });
        }
      }
    }
    dragging = null;
    pivot = null;
    loose = null;
    canvas.classList.remove('held');
  };
  canvas.addEventListener('pointerup', letGo);
  canvas.addEventListener('pointercancel', letGo);

  /** Two fingers over the trackpad. The movement goes on for a while after the fingers are lifted. */
  function slide(event, lines) {
    const does = event.shiftKey ? controls.twoFingersShift : controls.twoFingers;
    const [dx, dy] = [-event.deltaX * lines, -event.deltaY * lines];
    if (!fingers || event.timeStamp - fingers.time > 100) {
      fingers = { does, shift: event.shiftKey, over: false };
      pivot = null;
    } else if (fingers.zoomKey) {
      // When the zoom key is released, what is left of the scroll must not move the model.
      fingers.over = true;
    } else if (fingers.does !== does) {
      // When Shift is released, what is left of a turn must not move the model.
      fingers.over = fingers.shift && !event.shiftKey;
      fingers.does = does;
      fingers.shift = event.shiftKey;
    }
    fingers.time = event.timeStamp;
    if (fingers.over) {
      return;
    }
    if (does === 'turn') {
      loose = null;
      const sign = controls.reverseTwoFingerTurn ? -1 : 1;
      turn(dx * sign, dy * sign, false);
    } else if (does === 'move') {
      move(controls.reverseMoveX ? -dx : dx, controls.reverseMoveY ? -dy : dy);
    } else {
      zoomBy(wheelFactor(dy), zoomPlace(event));
    }
  }

  /** Whether two fingers made this scroll, and not a mouse wheel. */
  function byTrackpad(event) {
    if (controls.scrolling !== 'automatic') {
      return controls.scrolling === 'trackpad';
    }
    // Two fingers on a Mac trackpad scroll in pixels, which Chromium reports as three times as much in wheelDelta.
    return event.deltaMode === 0 && Math.abs(event.wheelDeltaY + 3 * event.deltaY) < 1
      && Math.abs(event.wheelDeltaX + 3 * event.deltaX) < 1;
  }

  // A pinch arrives as a scroll with Ctrl. Only the keyboard tells whether the key is really held.
  const MAC = navigator.platform.startsWith('Mac');
  let ctrlDown = false;
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(type, (event) => {
      ctrlDown = event.ctrlKey;
    });
  }
  window.addEventListener('blur', () => {
    ctrlDown = false;
  });

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    const { shiftKey, ctrlKey, metaKey, altKey } = event;
    const only = (key) => key && [shiftKey, ctrlKey, metaKey, altKey].filter(Boolean).length === 1;
    const ctrl = only(ctrlKey) && ctrlDown;
    if ({ alt: only(altKey), ctrl, cmd: MAC ? only(metaKey) : ctrl }[controls.scrollZoomKey]) {
      fingers = { zoomKey: true, time: event.timeStamp };
      zoomBy(wheelFactor(-event.deltaY * lines), zoomPlace(event));
      return;
    }
    if (ctrlKey || metaKey) {
      zoomBy(Math.exp(-event.deltaY * (ctrlKey ? 0.01 : 0.005) * zoomSign()), zoomPlace(event));
      return;
    }
    if (byTrackpad(event)) {
      slide(event, lines);
      return;
    }
    if (event.deltaX) {
      // A mouse wheel moves the model the other way than two fingers do, as in SolidCraft.
      move(event.deltaX * lines * (controls.reverseMoveX ? -1 : 1), 0);
    }
    if (event.deltaY) {
      wheelLeft -= event.deltaY * lines;
      wheelAt = zoomPlace(event);
      redraw();
    }
  }, { passive: false });

  // --- The 3D mouse -------------------------------------------------------------------------------------------------

  let active = false; // This tab is the one that the user works in.
  let capMoves = false; // The user moves the cap. Else, the software changes the view by itself, such as for Fit.
  let capPivot = [0, 0, 0]; // The point that the 3D mouse turns around.
  let capCamera = null; // The camera as the software of the 3D mouse has it. It can lie on its side when ours is level.
  let capHeight = 0; // The height of the view as that software has it.
  let ray = null; // The place from which the 3D mouse looks for the surface of the model.

  // How far the camera of the 3D mouse stands from the middle of the model. The view has no perspective, so it only has to
  // be outside the model.
  const standOff = () => radius * 3;

  /** The camera with the directions `r`, `u` and `b` at the place `from`, as a matrix of which these four are the columns. */
  const matrix = ({ r, u, b }, from) => [...[0, 1, 2].flatMap((k) => [r[k], u[k], b[k], from[k]]), 0, 0, 0, 1];

  /** The properties of the view that the software of the 3D mouse asks for. */
  const capReads = {
    'coordinateSystem': () => [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1], // Z is up.
    'views.front': () => matrix(ScCamera.level(...VIEWS.front), [0, 0, 0]),
    'view.perspective': () => false,
    'view.rotatable': () => true,
    'view.affine': () => {
      const now = gliding ? gliding.to : camera;
      capCamera = now;
      return matrix(now, ScCamera.add(now.target, now.b, standOff() - ScCamera.dot(now.target, now.b)));
    },
    'view.extents': () => {
      if (!scale()) {
        return undefined; // The tab is not shown.
      }
      endGlide();
      const [x, y] = [canvas.clientWidth / 2 / scale(), viewHeight() / 2];
      capHeight = 2 * y;
      return [-x, -y, -2 * standOff(), x, y, 2 * standOff()];
    },
    'model.extents': () => [...size.map((n) => -n), ...size],
    'model.unitsToMeters': () => 1,
    'selection.empty': () => true,
    'pivot.user': () => false,
    'hit.lookat': () => {
      const depth = ray && depthAt(ray);
      return typeof depth === 'number' ? ScCamera.add(ray, camera.b, depth) : undefined;
    },
  };

  const viewHeight = () => canvas.clientHeight / scale();
  const upright = () => !controls.freeTurn || controls.cap.upright;

  /** Whether the camera of the software is shown as it is. The settings of SolidCraft only apply to movements of the cap. */
  const asSent = () => !capMoves || controls.cap.plain;

  /** Moves the model by the movement `motion` of the cap, with the settings of SolidCraft unless `settings` is false. */
  function capStep(motion, settings, level = false) {
    const { source, times } = controls.cap;
    const step = settings ? source.map((from, k) => motion[from] * times[k]) : motion;
    camera = ScCamera.capMoved(camera, step, capPivot, viewHeight(), { upright: upright(), level });
    if (step[1]) {
      zoomBy(Math.exp(step[1] * ScCamera.CAP.zoom), [0, 0]);
    }
    fitted = false;
    redraw();
  }

  /** What the software of the 3D mouse changes. */
  const capWrites = {
    'motion': (on) => {
      capMoves = on;
      if (on) {
        endGlide();
        wheelLeft = 0;
        fitted = false;
      }
      pivot = null;
      loose = null;
    },
    'view.affine': (m) => {
      endGlide();
      const [r, u, b, place] = [0, 1, 2, 3].map((k) => [m[k], m[k + 4], m[k + 8]]);
      // Turning by nothing squares the directions up.
      const sent = { ...ScCamera.turned({ r, u, b }, b, 0), target: ScCamera.add(place, b, -standOff()) };
      if (asSent() && (!upright() || ScCamera.isLevel(sent))) {
        camera = { ...camera, ...sent };
      } else if (!capMoves) {
        camera = ScCamera.around({ ...camera, ...sent }, ScCamera.dragged(sent, 0, 0, false), capPivot);
      } else {
        const from = capCamera || camera;
        capStep(ScCamera.capMotion(from, sent, capPivot, capHeight || viewHeight()), !asSent(),
          ScCamera.isLevel(from) && ScCamera.isLevel(sent));
      }
      capCamera = sent;
      fitted = false;
      redraw();
    },
    'view.extents': ([x0, y0, , x1, y1]) => {
      if (!scale() || !(x1 > x0 && y1 > y0)) {
        return;
      }
      if (asSent()) {
        zoomBy(canvas.clientWidth / (x1 - x0) / scale(), [0, 0]);
      } else {
        const larger = (capHeight || viewHeight()) / (y1 - y0);
        capStep([0, Math.log(larger) / ScCamera.CAP.zoom, 0, 0, 0, 0], true);
      }
      capHeight = y1 - y0;
    },
    'pivot.position': (point) => {
      capPivot = point;
    },
    'hit.lookfrom': (from) => {
      ray = from;
    },
  };

  const cap = ScSpaceMouse.make({
    read: (name) => (parts && capReads[name] ? capReads[name]() : undefined),
    write: (name, value) => parts && capWrites[name] && capWrites[name](value),
  });

  /** Lets the 3D mouse move this tab when the user works in it, unless SolidCraft's settings turn the 3D mouse off. */
  const updateCap = () => cap.use(active && !!parts && controls.cap.on);

  new ResizeObserver(() => {
    framePicture();
    redraw();
  }).observe(stage);

  // VS Code can take the graphics memory away when many previews are open. The model is then sent to it again.
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    glState = startGl();
    for (const part of parts || []) {
      uploadSurface(part);
      if (part.lines) {
        uploadLines(part);
      }
    }
    redraw();
  });

  // --- Messages from the extension ----------------------------------------------------------------------------------

  const pause = () => new Promise((resolve) => setTimeout(resolve, 0));

  function dropModel() {
    gliding = null;
    wheelLeft = 0;
    if (parts) {
      release(parts);
      parts = null;
      capMoves = false;
      camera = { ...camera, ...ScCamera.level(...VIEWS[lastView]) };
      fitted = true;
      updateCap();
    }
    axes.draw(camera);
    setMode(false);
  }

  async function loadModel(uri) {
    const mine = ++loadTurn;
    try {
      const answer = await fetch(uri);
      if (!answer.ok) {
        throw new Error('The 3D model could not be read.');
      }
      const bodies = ScGlb.readGlb(await answer.arrayBuffer());
      if (mine !== loadTurn) {
        return;
      }
      const box = ScGlb.centre(bodies);
      const first = !parts;
      glState = glState || startGl();
      release(parts);
      parts = bodies;
      size = box.size;
      radius = Math.hypot(...size) || 1;
      if (first || fitted) {
        const now = gliding ? gliding.to : camera;
        gliding = null;
        camera = fittedCamera(now);
        fitted = true;
      } else {
        // The camera stays where it is in the design, as in SolidCraft, while the middle of the model can have moved.
        endGlide();
        camera.target = camera.target.map((n, k) => n + middle[k] - box.middle[k]);
      }
      middle = box.middle;
      pivot = null;
      parts.forEach(uploadSurface);
      loading.hidden = true;
      setMode(true);
      updateCap();
      redraw();
      for (const part of bodies) {
        await pause();
        if (mine !== loadTurn || parts !== bodies) {
          return;
        }
        part.lines = ScGlb.edgeLines(part);
        uploadLines(part);
        redraw();
      }
    } catch (err) {
      if (mine === loadTurn) {
        dropModel();
        loading.hidden = true;
        vscode.postMessage({ failed: err.message });
      }
    }
  }

  window.addEventListener('message', ({ data }) => {
    if (data.controls) {
      controls = data.controls;
      standUp();
      updateCap();
    }
    if (data.active !== undefined) {
      active = data.active;
      updateCap();
    }
    if (data.picture) {
      showPicture(data.picture);
    }
    if (data.note !== undefined) {
      note.textContent = data.note;
      note.hidden = !data.note;
    }
    if (data.missing !== undefined) {
      // Without SolidCraft there is only one picture, so there is no other view to go to.
      byId('missing').hidden = !data.missing;
      byId('axes').toggleAttribute('hidden', data.missing);
      byId('home').hidden = data.missing;
      byId('axes').parentElement.classList.toggle('alone', data.missing);
    }
    if (data.loading !== undefined) {
      loading.hidden = !data.loading;
    }
    if (data.model) {
      loadModel(data.model);
    } else if (data.model === null) {
      loadTurn++;
      dropModel();
    }
  });
  setMode(false);
  axes.draw(camera);
  vscode.postMessage({ ready: true });
})();
