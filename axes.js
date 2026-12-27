// The axis widget in the corner of the tab. It shows how the model is turned. A click on a tip looks along that axis,
// and a drag anywhere on the circle turns the model.
const ScAxes = (() => {
  const LENGTH = 32;
  const TIP = 11;
  const RING = 5.8;
  const CLICK = 4; // A press that moves further than this many pixels is a drag.
  const COLORS = ['#cb4841', '#5da846', '#4361dd'];
  const TIPS = [0, 1, 2].flatMap((k) => [1, -1].map((sign) => ({
    k, sign, name: 'XYZ'[k], way: [0, 1, 2].map((i) => (i === k ? sign : 0)),
  })));

  function shape(kind, attributes, parent) {
    const made = document.createElementNS('http://www.w3.org/2000/svg', kind);
    for (const [name, value] of Object.entries(attributes)) {
      made.setAttribute(name, value);
    }
    parent.append(made);
    return made;
  }

  /** Makes the widget in `svg`. `on.tip(way)` gets the direction of a clicked tip, `on.drag(dx, dy, event)` a drag. */
  function make(svg, on) {
    shape('circle', { class: 'ring', r: 49.5 }, svg);
    const hint = shape('title', {}, svg);
    const back = shape('g', {}, svg);
    shape('circle', { class: 'centre', r: 3.6 }, svg);
    const front = shape('g', {}, svg);
    const drawn = TIPS.map((tip) => {
      const group = shape('g', { class: tip.sign > 0 ? 'tip' : 'tip minus' }, back);
      const line = shape('line', { stroke: COLORS[tip.k], 'stroke-width': 4 }, group);
      const ball = shape('circle', { r: tip.sign > 0 ? TIP : RING, stroke: COLORS[tip.k], 'stroke-width': tip.sign > 0 ? 0 : 2 }, group);
      ball.style.fill = tip.sign > 0 ? COLORS[tip.k] : '';
      let letter = null;
      if (tip.sign > 0) {
        letter = shape('text', {}, group);
        letter.textContent = tip.name;
      }
      return { ...tip, group, line, ball, letter, x: 0, y: 0, depth: 0 };
    });

    /** Shows the axes as the camera sees them. */
    function draw({ r, u, b }) {
      for (const tip of drawn) {
        tip.x = r[tip.k] * tip.sign * LENGTH;
        tip.y = -u[tip.k] * tip.sign * LENGTH;
        tip.depth = b[tip.k] * tip.sign;
        // The line of an open ring stops at its edge.
        const far = Math.hypot(tip.x, tip.y);
        const stop = tip.sign > 0 ? 1 : Math.max(0, 1 - (RING + 1) / (far || 1));
        tip.line.setAttribute('x2', tip.x * stop);
        tip.line.setAttribute('y2', tip.y * stop);
        for (const [name, value] of [['cx', tip.x], ['cy', tip.y]]) {
          tip.ball.setAttribute(name, value);
        }
        if (tip.letter) {
          tip.letter.setAttribute('x', tip.x);
          tip.letter.setAttribute('y', tip.y);
        }
        // The open rings are paler, and so are the lines that point away from the viewer.
        tip.line.style.opacity = tip.sign > 0 && tip.depth > 0 ? 1 : 0.6;
        tip.ball.style.opacity = tip.sign > 0 ? 1 : 0.6;
      }
      drawn.sort((a, c) => a.depth - c.depth);
      drawn.forEach((tip, i) => (i < 3 ? back : front).append(tip.group));
    }

    const at = (event) => {
      const box = svg.getBoundingClientRect();
      const [x, y] = [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2];
      return [...drawn].reverse().find((tip) => Math.hypot(tip.x - x, tip.y - y) <= TIP) || null;
    };
    let press = null;
    svg.addEventListener('contextmenu', (event) => event.preventDefault());
    svg.addEventListener('pointerdown', (event) => {
      if (event.button === 0) {
        press = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, tip: at(event), drag: false };
        svg.setPointerCapture(event.pointerId);
      }
    });
    svg.addEventListener('pointermove', (event) => {
      if (!press) {
        const tip = at(event);
        svg.style.cursor = tip ? 'pointer' : 'grab';
        const text = tip ? `Look along ${tip.sign > 0 ? '' : '-'}${tip.name}` : 'Drag to turn the model';
        if (hint.textContent !== text) {
          hint.textContent = text;
        }
        return;
      }
      if (!press.drag && Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > CLICK) {
        press.drag = true;
        svg.style.cursor = 'grabbing';
        on.dragStart();
      }
      if (press.drag) {
        on.drag(event.clientX - press.x, event.clientY - press.y, event);
        press.x = event.clientX;
        press.y = event.clientY;
      }
    });
    const letGo = (event) => {
      const was = press;
      press = null;
      svg.style.cursor = '';
      if (was && was.drag) {
        on.dragEnd();
      } else if (was && was.tip && event.type === 'pointerup') {
        on.tip(was.tip.way);
      }
    };
    svg.addEventListener('pointerup', letGo);
    svg.addEventListener('pointercancel', letGo);
    return { draw };
  }

  return { make };
})();
