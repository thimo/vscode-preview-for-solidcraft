// Makes small GLB files for the tests.
const FLOAT = 5126;
const INDEX_TYPES = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array };

/**
 * A GLB file. A mesh is `{ points, normals, indices }` with lists of numbers, and every mesh gets a node of its own unless
 * `nodes` is given. `change` can alter the JSON part before it is written.
 */
function glb(meshes, { nodes, roots, change } = {}) {
  const parts = [];
  let length = 0;
  const json = { accessors: [], bufferViews: [], meshes: [] };
  const add = (Type, componentType, values, width) => {
    const bytes = Buffer.from(Type.from(values).buffer);
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length });
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType, count: values.length / width });
    const padded = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
    bytes.copy(padded);
    parts.push(padded);
    length += padded.length;
    return json.accessors.length - 1;
  };
  for (const { points, normals, indices, indexType = 5123, material, mode } of meshes) {
    const attributes = { POSITION: add(Float32Array, FLOAT, points, 3), NORMAL: add(Float32Array, FLOAT, normals, 3) };
    json.meshes.push({ primitives: [{ attributes, indices: add(INDEX_TYPES[indexType], indexType, indices, 1), material, mode }] });
  }
  json.nodes = nodes || meshes.map((_, mesh) => ({ mesh }));
  json.scenes = [{ nodes: roots || json.nodes.map((_, index) => index) }];
  if (change) {
    change(json);
  }
  const text = JSON.stringify(json);
  const head = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const binary = Buffer.concat(parts);
  const chunk = (data, type) => {
    const start = Buffer.alloc(8);
    start.writeUInt32LE(data.length, 0);
    start.writeUInt32LE(type, 4);
    return Buffer.concat([start, data]);
  };
  const body = Buffer.concat([chunk(head, 0x4e4f534a), chunk(binary, 0x004e4942)]);
  const file = Buffer.alloc(12);
  file.writeUInt32LE(0x46546c67, 0);
  file.writeUInt32LE(2, 4);
  file.writeUInt32LE(12 + body.length, 8);
  return new Uint8Array(Buffer.concat([file, body])).buffer;
}

/** Flat faces with four corners each. Every face has its own points and normals, as in an export of SolidCraft. */
function faces(...list) {
  const mesh = { points: [], normals: [], indices: [] };
  for (const corners of list) {
    const [a, b, , d] = corners;
    const u = b.map((n, k) => n - a[k]);
    const v = d.map((n, k) => n - a[k]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const normal = cross.map((n) => n / Math.hypot(...cross));
    const first = mesh.points.length / 3;
    mesh.points.push(...corners.flat());
    corners.forEach(() => mesh.normals.push(...normal));
    mesh.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }
  return mesh;
}

/** A box between the corners `low` and `high`, in the directions of the GLB file. */
function boxBetween([x0, y0, z0], [x, y, z]) {
  return faces(
    [[x0, y0, z0], [x0, y, z0], [x, y, z0], [x, y0, z0]],
    [[x0, y0, z], [x, y0, z], [x, y, z], [x0, y, z]],
    [[x0, y0, z0], [x, y0, z0], [x, y0, z], [x0, y0, z]],
    [[x0, y, z0], [x0, y, z], [x, y, z], [x, y, z0]],
    [[x0, y0, z0], [x0, y0, z], [x0, y, z], [x0, y, z0]],
    [[x, y0, z0], [x, y, z0], [x, y, z], [x, y0, z]],
  );
}

/** A box from the origin to (x, y, z), in the directions of the GLB file. */
const box = (x, y, z) => boxBetween([0, 0, 0], [x, y, z]);

/** A box with half the sizes `half` around `middle`, both in the directions of the design, where Z is up. */
function designBox([a, b, c], [x, y, z] = [0, 0, 0]) {
  return boxBetween([x - a, z - c, -y - b], [x + a, z + c, -y + b]);
}

module.exports = { glb, faces, box, boxBetween, designBox };
