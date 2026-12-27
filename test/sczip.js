const assert = require('assert');
const test = require('node:test');
const zlib = require('zlib');
const { readEntry } = require('../sczip.js');

const STORED = 0;
const DEFLATED = 8;

/**
 * A zip archive with the entries `{ name, data, method }`. `localExtra` and `extra` are the lengths of the extra field
 * before the data and in the directory, which can differ. The checksums stay 0, because readEntry does not check them.
 */
function zip(entries, { comment = '' } = {}) {
  const files = [];
  const directory = [];
  let at = 0;
  for (const { name, data, method = STORED, localExtra = 0, extra = 0 } of entries) {
    const packed = method === DEFLATED ? zlib.deflateRawSync(data) : Buffer.from(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    local.writeUInt16LE(localExtra, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt16LE(Buffer.byteLength(name), 28);
    central.writeUInt16LE(extra, 30);
    central.writeUInt32LE(at, 42);
    directory.push(central, Buffer.from(name), Buffer.alloc(extra));
    files.push(local, Buffer.from(name), Buffer.alloc(localExtra), packed);
    at += 30 + Buffer.byteLength(name) + localExtra + packed.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...files, list, end, Buffer.from(comment)]);
}

const text = 'a picture, a picture, a picture, a picture';

test('a stored and a deflated entry are read', () => {
  for (const method of [STORED, DEFLATED]) {
    const archive = zip([{ name: 'design.ron', data: 'x' }, { name: 'cache/thumbnail.png', data: text, method }]);
    assert.strictEqual(readEntry(archive, 'cache/thumbnail.png').toString(), text, `method ${method}`);
  }
});

test('extra fields and a comment at the end of the archive do not move the entry', () => {
  const archive = zip(
    [{ name: 'first', data: 'one', localExtra: 7, extra: 5 }, { name: 'second', data: text, localExtra: 11, extra: 3 }],
    { comment: 'saved by a test'.repeat(100) },
  );
  assert.strictEqual(readEntry(archive, 'first').toString(), 'one');
  assert.strictEqual(readEntry(archive, 'second').toString(), text);
});

test('a name with letters outside ASCII is found', () => {
  assert.strictEqual(readEntry(zip([{ name: 'maße/één.png', data: text }]), 'maße/één.png').toString(), text);
});

test('an entry that the archive does not have gives null', () => {
  assert.strictEqual(readEntry(zip([{ name: 'design.ron', data: 'x' }]), 'cache/thumbnail.png'), null);
  assert.strictEqual(readEntry(zip([]), 'cache/thumbnail.png'), null);
});

test('a file that is not a zip archive is refused', () => {
  const whole = zip([{ name: 'a', data: text }]);
  const files = [Buffer.alloc(0), Buffer.from('short'), Buffer.from('plain text '.repeat(20)), whole.subarray(0, whole.length - 1)];
  for (const file of files) {
    assert.throws(() => readEntry(file, 'a'), /not a zip archive/);
  }
});

test('a damaged archive gives an error that names the damage', () => {
  const archive = () => zip([{ name: 'a', data: text }]);
  const directory = archive();
  directory.writeUInt32LE(0, directory.readUInt32LE(directory.length - 6));
  assert.throws(() => readEntry(directory, 'a'), /directory of this file is damaged/);

  const outside = archive();
  outside.writeUInt32LE(outside.length, outside.length - 6);
  assert.throws(() => readEntry(outside, 'a'), /directory of this file is damaged/);

  const header = archive();
  header.writeUInt32LE(0, 0);
  assert.throws(() => readEntry(header, 'a'), /entry a is damaged/);

  const method = archive();
  method.writeUInt16LE(12, method.readUInt32LE(method.length - 6) + 10);
  assert.throws(() => readEntry(method, 'a'), /compression this preview cannot read/);

  const packed = zip([{ name: 'a', data: text, method: DEFLATED }]);
  packed.fill(0xff, 31, 35);
  assert.throws(() => readEntry(packed, 'a'), { code: 'Z_DATA_ERROR' });
});
