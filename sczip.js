// Reads one entry from a zip archive held in a Buffer. A SolidCraft design file (.sc) is a zip archive.
const zlib = require('zlib');

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;

/** Returns the contents of the entry `name` as a Buffer, or null when the archive has no such entry. */
function readEntry(buf, name) {
  // The end record sits at the end of the file, before a comment of at most 65535 bytes.
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === END_OF_DIRECTORY) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    throw new Error('This file is not a zip archive.');
  }
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== DIRECTORY_ENTRY) {
      throw new Error('The zip directory of this file is damaged.');
    }
    const method = buf.readUInt16LE(at + 10);
    const packedSize = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const entryName = buf.toString('utf8', at + 46, at + 46 + nameLength);
    if (entryName === name) {
      if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL_HEADER) {
        throw new Error('The zip entry ' + name + ' is damaged.');
      }
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const packed = buf.subarray(start, start + packedSize);
      if (method === 0) {
        return Buffer.from(packed);
      }
      if (method === 8) {
        return zlib.inflateRawSync(packed);
      }
      throw new Error('The zip entry ' + name + ' uses a compression this preview cannot read.');
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

module.exports = { readEntry };
