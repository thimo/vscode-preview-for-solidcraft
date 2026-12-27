const assert = require('assert');
const test = require('node:test');
const { readGlb, centre, edgeLines } = require('../glb.js');
const { glb, faces, box } = require('./support/glb-file.js');


/** The lines as sorted texts such as `0,0,0 1,0,0`, so that the order does not matter. */
function lineTexts(lines) {
  const found = [];
  for (let i = 0; i < lines.length; i += 6) {
    const ends = [lines.slice(i, i + 3), lines.slice(i + 3, i + 6)].map((end) => [...end].map((n) => +n.toFixed(4) + 0).join(','));
    found.push(ends.sort().join(' '));
  }
  return found.sort();
}

const near = (values, expected, message) => {
  assert.strictEqual(values.length, expected.length, message);
  expected.forEach((n, i) => assert(Math.abs(values[i] - n) < 1e-6, `${message || ''} ${[...values]} is not ${expected}`));
};

/** The first point and the first normal of the only body in a file with one node, which has the values of `node`. */
function placed(node, point, normal) {
  const mesh = { points: [...point, ...point, ...point], normals: [...normal, ...normal, ...normal], indices: [0, 1, 2] };
  const [body] = readGlb(glb([mesh], { nodes: [{ mesh: 0, ...node }] }));
  return { point: [...body.points.slice(0, 3)], normal: [...body.normals.slice(0, 3)] };
}

const HALF = Math.SQRT1_2;

test('Y up in the file becomes Z up in the design, for points and normals', () => {
  const { point, normal } = placed({}, [1, 2, 3], [0, 1, 0]);
  near(point, [1, -3, 2]);
  near(normal, [0, 0, 1]);
});

test('a node moves, turns and scales its points, and only turns its normals', () => {
  // A quarter turn around Y takes X to -Z, which is +Y in the design.
  const node = { translation: [10, 20, 30], rotation: [0, HALF, 0, HALF], scale: [2, 2, 2] };
  const { point, normal } = placed(node, [1, 0, 0], [1, 0, 0]);
  near(point, [10, -28, 20]);
  near(normal, [0, 1, 0], 'the normal keeps length 1 and is not moved');
});

test('each axis of a rotation and a scale goes to its own place', () => {
  near(placed({ scale: [2, 3, 5] }, [1, 1, 1], [0, 1, 0]).point, [2, -5, 3]);
  // A quarter turn around X takes Y to Z, and one around Z takes X to Y.
  near(placed({ rotation: [HALF, 0, 0, HALF] }, [0, 1, 0], [0, 1, 0]).point, [0, -1, 0]);
  near(placed({ rotation: [0, 0, HALF, HALF] }, [1, 0, 0], [1, 0, 0]).point, [0, 0, 1]);
});

test('a matrix of a node is read column by column', () => {
  const matrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 5, 6, 7, 1];
  near(placed({ matrix }, [1, 0, 0], [1, 0, 0]).point, [5, -6, 6]);
});

test('the node above applies after the node below', () => {
  const mesh = { points: [1, 0, 0, 1, 0, 0, 1, 0, 0], normals: [1, 0, 0, 1, 0, 0, 1, 0, 0], indices: [0, 1, 2] };
  const nodes = [{ rotation: [0, HALF, 0, HALF], children: [1] }, { mesh: 0, translation: [2, 0, 0] }];
  const [body] = readGlb(glb([mesh], { nodes, roots: [0] }));
  near(body.points.slice(0, 3), [0, 3, 0], 'moved to 3 on X, and then turned');
});

test('the root of an export of SolidCraft brings back the directions of the design', () => {
  // SolidCraft turns its Z up to Y up with this node, and writes metres.
  const root = { rotation: [-HALF, 0, 0, HALF], scale: [0.001, 0.001, 0.001] };
  const { point, normal } = placed(root, [10, 20, 30], [0, 0, 1]);
  near(point, [0.01, 0.02, 0.03]);
  near(normal, [0, 0, 1]);
});

test('indices of one, two and four bytes and the colour of the material are read', () => {
  for (const indexType of [5121, 5123, 5125]) {
    const [body] = readGlb(glb([{ ...box(1, 1, 1), indexType }]));
    assert.deepStrictEqual([...body.indices.slice(0, 6)], [0, 1, 2, 0, 2, 3], String(indexType));
    assert.strictEqual(body.indices.length, 36);
  }
  const red = glb([{ ...box(1, 1, 1), material: 0 }, box(1, 1, 1)], {
    change: (json) => (json.materials = [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 0.5] } }]),
  });
  const [first, second] = readGlb(red);
  assert.deepStrictEqual(first.color, [1, 0, 0, 0.5]);
  assert.deepStrictEqual(second.color, [0.43, 0.49, 0.56, 1]);
});

test('a file that is not a GLB file is refused', () => {
  const text = new Uint8Array(Buffer.from('solid cube, this is an STL file')).buffer;
  for (const file of [new ArrayBuffer(0), new ArrayBuffer(19), text]) {
    assert.throws(() => readGlb(file), /not a GLB file/);
  }
});

test('a layout that cannot be read is refused', () => {
  const interleaved = glb([box(1, 1, 1)], { change: (json) => (json.bufferViews[0].byteStride = 24) });
  assert.throws(() => readGlb(interleaved), /layout that this preview cannot read/);
  const signed = glb([box(1, 1, 1)], { change: (json) => (json.accessors[0].componentType = 5122) });
  assert.throws(() => readGlb(signed), /layout that this preview cannot read/);
  const tight = glb([box(1, 1, 1)], { change: (json) => (json.bufferViews[0].byteStride = 12) });
  assert.strictEqual(readGlb(tight).length, 1);
});

test('a design without bodies says so', () => {
  const without = [
    glb([]),
    glb([{ ...box(1, 1, 1), mode: 1 }]),
    glb([box(1, 1, 1)], { change: (json) => delete json.meshes[0].primitives[0].indices }),
    glb([box(1, 1, 1)], { change: (json) => delete json.scenes }),
  ];
  for (const file of without) {
    assert.throws(() => readGlb(file), /no bodies to show/);
  }
});

test('the middle and half the size cover all bodies, and the middle moves to the origin', () => {
  // In the design: X from 0 to 2, Y from -5 to 0 and Z from 0 to 3. The second body reaches to X = 10.
  const far = box(2, 3, 5);
  far.points = far.points.map((n, i) => (i % 3 === 0 ? n + 8 : n));
  const bodies = readGlb(glb([box(2, 3, 5), far]));
  const { middle, size } = centre(bodies);
  near(middle, [5, -2.5, 1.5]);
  near(size, [5, 2.5, 1.5]);
  const after = centre(bodies);
  near(after.middle, [0, 0, 0]);
  near(after.size, size);
});

test('a box has a line on each of its 12 edges and none across a face', () => {
  const [body] = readGlb(glb([box(1, 1, 1)]));
  const lines = lineTexts(edgeLines(body));
  assert.strictEqual(lines.length, 12);
  assert.strictEqual(new Set(lines).size, 12);
  for (const line of lines) {
    const [from, to] = line.split(' ').map((end) => end.split(','));
    assert.strictEqual(from.filter((n, k) => n !== to[k]).length, 1, `${line} runs along one axis`);
  }
});

/** Two faces that share the edge from (0, 0, 0) to (0, 1, 0), where the second one bends away by `degrees`. */
function bent(degrees) {
  const [x, z] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return faces([[-1, 0, 0], [0, 0, 0], [0, 1, 0], [-1, 1, 0]], [[0, 0, 0], [x, 0, z], [x, 1, z], [0, 1, 0]]);
}

test('a smooth transition between two faces has no line, and a crease has one', () => {
  // Each face has 4 sides. The shared side gets no line when smooth, and one line when not.
  for (const [degrees, expected] of [[0, 6], [10, 6], [20, 7], [90, 7]]) {
    const [body] = readGlb(glb([bent(degrees)]));
    assert.strictEqual(lineTexts(edgeLines(body)).length, expected, `${degrees} degrees`);
  }
});

test('the border of an open surface has a line', () => {
  const [body] = readGlb(glb([faces([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]])]));
  // The face stands upright in the design: its Y in the file is Z.
  assert.deepStrictEqual(lineTexts(edgeLines(body)), ['0,0,0 0,0,1', '0,0,0 1,0,0', '0,0,1 1,0,1', '1,0,0 1,0,1']);
});

test('points at 0 and -0 are the same place', () => {
  // The reader of the file never gives both in one coordinate, so the body is made here.
  const mesh = faces([[-1, 0, 0], [0, 0, 0], [0, 1, 0], [-1, 1, 0]], [[-0, 0, -0], [1, 0, 0], [1, 1, 0], [-0, 1, -0]]);
  const body = { points: Float32Array.from(mesh.points), normals: Float32Array.from(mesh.normals), indices: Uint32Array.from(mesh.indices) };
  assert(Object.is(body.points[12], -0));
  assert.strictEqual(lineTexts(edgeLines(body)).length, 6);
});

test('a normal without a length stays without one, and does not become an invalid number', () => {
  near(placed({}, [1, 0, 0], [0, 0, 0]).normal, [0, 0, 0]);
});

test('two faces that go along a shared edge in the same direction still share it', () => {
  const mesh = faces([[-1, 0, 0], [0, 0, 0], [0, 1, 0], [-1, 1, 0]], [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
  // The corners of the second face in the other order, as in a mesh with a face that is turned inside out.
  mesh.indices.splice(6, 6, 4, 6, 5, 4, 7, 6);
  const [body] = readGlb(glb([mesh]));
  assert.strictEqual(lineTexts(edgeLines(body)).length, 6);
});

test('a triangle with two corners in one place adds no line', () => {
  const mesh = faces([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]);
  mesh.points.push(0, 0, 0);
  mesh.normals.push(0, 0, 1);
  mesh.indices.push(0, 4, 0);
  const [body] = readGlb(glb([mesh]));
  assert.strictEqual(lineTexts(edgeLines(body)).length, 4);
});
