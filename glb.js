// Reads the GLB file that SolidCraft exports, and works out the middle, the size and the edge lines of its bodies. This
// file does not draw, so that the tab and the tests can both use it.
const ScGlb = (() => {
  // Two triangles that meet at more than this angle get an edge line.
  const EDGE_COS = Math.cos((15 * Math.PI) / 180);
  const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  function multiply(a, b) {
    const out = new Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function nodeMatrix(node) {
    if (node.matrix) {
      return node.matrix;
    }
    const [x, y, z, w] = node.rotation || [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale || [1, 1, 1];
    const [tx, ty, tz] = node.translation || [0, 0, 0];
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      tx, ty, tz, 1,
    ];
  }

  /** The bodies in a GLB file, with their points in the design's own directions: Z is up. */
  function readGlb(buffer) {
    const head = new DataView(buffer);
    if (buffer.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) {
      throw new Error('The exported model is not a GLB file.');
    }
    const jsonLength = head.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
    const binary = 20 + jsonLength + 8;
    const TYPES = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
    const array = (index, width) => {
      const accessor = json.accessors[index];
      const view = json.bufferViews[accessor.bufferView];
      const Type = TYPES[accessor.componentType];
      if (!Type || (view.byteStride && view.byteStride !== width * Type.BYTES_PER_ELEMENT)) {
        throw new Error('The exported model has a layout that this preview cannot read.');
      }
      const start = binary + (view.byteOffset || 0) + (accessor.byteOffset || 0);
      return new Type(buffer.slice(start, start + accessor.count * width * Type.BYTES_PER_ELEMENT));
    };
    const found = [];
    const visit = (index, parent) => {
      const node = json.nodes[index];
      const m = multiply(parent, nodeMatrix(node));
      for (const primitive of node.mesh === undefined ? [] : json.meshes[node.mesh].primitives) {
        if ((primitive.mode === undefined || primitive.mode === 4) && primitive.indices !== undefined) {
          const material = (json.materials || [])[primitive.material] || {};
          found.push({
            points: transformed(array(primitive.attributes.POSITION, 3), m, 1),
            normals: transformed(array(primitive.attributes.NORMAL, 3), m, 0),
            indices: Uint32Array.from(array(primitive.indices, 1)),
            color: (material.pbrMetallicRoughness || {}).baseColorFactor || [0.43, 0.49, 0.56, 1],
          });
        }
      }
      (node.children || []).forEach((child) => visit(child, m));
    };
    ((json.scenes || [])[json.scene || 0] || { nodes: [] }).nodes.forEach((index) => visit(index, IDENTITY));
    if (!found.length) {
      throw new Error('The design has no bodies to show in 3D.');
    }
    return found;
  }

  /** Points (w = 1) or normals (w = 0) after `m`, turned from the Y-up of GLB to Z-up. */
  function transformed(values, m, w) {
    for (let i = 0; i < values.length; i += 3) {
      const [a, b, c] = [values[i], values[i + 1], values[i + 2]];
      let x = m[0] * a + m[4] * b + m[8] * c + m[12] * w;
      let y = m[1] * a + m[5] * b + m[9] * c + m[13] * w;
      let z = m[2] * a + m[6] * b + m[10] * c + m[14] * w;
      if (!w) {
        const length = Math.hypot(x, y, z) || 1;
        x /= length;
        y /= length;
        z /= length;
      }
      values[i] = x;
      values[i + 1] = -z;
      values[i + 2] = y;
    }
    return values;
  }

  /** Moves the middle of the model to the origin. Returns where it was, and half the size in each direction. */
  function centre(bodies) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (const { points } of bodies) {
      for (let i = 0; i < points.length; i++) {
        low[i % 3] = Math.min(low[i % 3], points[i]);
        high[i % 3] = Math.max(high[i % 3], points[i]);
      }
    }
    for (const { points } of bodies) {
      for (let i = 0; i < points.length; i++) {
        points[i] -= (low[i % 3] + high[i % 3]) / 2;
      }
    }
    return {
      middle: low.map((n, k) => (n + high[k]) / 2),
      size: low.map((n, k) => (high[k] - n) / 2),
    };
  }

  /** The point pairs of the edge lines: where the surface has a crease, or where it ends. */
  function edgeLines({ points, normals, indices }) {
    const count = points.length / 3;
    // One number per place, because faces that touch each have their own points there.
    const place = new Uint32Array(count);
    const bits = new Int32Array(points.buffer);
    let size = 2;
    while (size < count * 2) {
      size *= 2;
    }
    let slots = new Int32Array(size).fill(-1);
    for (let i = 0; i < count; i++) {
      // Adding 0 turns -0 into 0, so that both count as the same place.
      for (let k = 0; k < 3; k++) {
        points[i * 3 + k] += 0;
      }
      const [a, b, c] = [bits[i * 3], bits[i * 3 + 1], bits[i * 3 + 2]];
      let at = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
      at = (at ^ (at >>> 15)) & (size - 1);
      while (slots[at] >= 0) {
        const j = slots[at] * 3;
        if (bits[j] === a && bits[j + 1] === b && bits[j + 2] === c) {
          break;
        }
        at = (at + 1) & (size - 1);
      }
      if (slots[at] < 0) {
        slots[at] = i;
      }
      place[i] = slots[at];
    }

    size = 2;
    while (size < indices.length * 2) {
      size *= 2;
    }
    slots = new Int32Array(size).fill(-1);
    const matched = new Uint8Array(indices.length);
    const lines = [];
    const next = (h) => (h % 3 === 2 ? h - 2 : h + 1);
    const alike = (i, j) =>
      normals[i * 3] * normals[j * 3] + normals[i * 3 + 1] * normals[j * 3 + 1] + normals[i * 3 + 2] * normals[j * 3 + 2] >= EDGE_COS;
    const add = (h) => {
      const [i, j] = [indices[h] * 3, indices[next(h)] * 3];
      lines.push(points[i], points[i + 1], points[i + 2], points[j], points[j + 1], points[j + 2]);
    };
    for (let h = 0; h < indices.length; h++) {
      const [from, to] = [place[indices[h]], place[indices[next(h)]]];
      if (from === to) {
        matched[h] = 1;
        continue;
      }
      const [low, high] = from < to ? [from, to] : [to, from];
      let at = Math.imul(low, 73856093) ^ Math.imul(high, 19349663);
      at = (at ^ (at >>> 15)) & (size - 1);
      for (;;) {
        const other = slots[at];
        if (other < 0) {
          slots[at] = h;
          break;
        }
        const [a, b] = [indices[other], indices[next(other)]];
        const same = place[a] === from && place[b] === to;
        if (same || (place[a] === to && place[b] === from)) {
          if (!matched[other]) {
            const [i, j] = same ? [a, b] : [b, a];
            if (!alike(i, indices[h]) || !alike(j, indices[next(h)])) {
              add(h);
            }
          }
          matched[other] = 1;
          matched[h] = 1;
          break;
        }
        at = (at + 1) & (size - 1);
      }
    }
    for (let h = 0; h < indices.length; h++) {
      if (!matched[h]) {
        add(h);
      }
    }
    return new Float32Array(lines);
  }

  return { readGlb, centre, edgeLines };
})();
if (typeof module !== 'undefined') {
  module.exports = ScGlb;
}
