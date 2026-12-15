import { crc32, deflateRawSync } from "node:zlib";

/**
 * One entry zipped the way actions/upload-artifact v4 zips it, byte for byte
 * the layout of test/fixtures/upload-artifact-v4-*.zip (a real artifact from
 * this repository's own runs): a Unix "made by" of 0x032d, version 20 to
 * extract, flag 0x8 alone, deflate, zero CRC and sizes in the local header,
 * a PK\x07\x08 data descriptor after the data, and external attributes
 * 0x81a40020 (a regular 0644 file with the DOS archive bit).
 */
export function uploadArtifactZip(name: string, data: Buffer): Buffer {
  const fileName = Buffer.from(name, "utf8");
  const compressed = deflateRawSync(data);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x8, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(0x2066, 10);
  local.writeUInt16LE(0x5d48, 12);
  local.writeUInt16LE(fileName.length, 26);
  const descriptor = Buffer.alloc(16);
  descriptor.writeUInt32LE(0x08074b50, 0);
  descriptor.writeUInt32LE(crc, 4);
  descriptor.writeUInt32LE(compressed.length, 8);
  descriptor.writeUInt32LE(data.length, 12);
  const record = Buffer.concat([local, fileName, compressed, descriptor]);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(0x032d, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x8, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(0x2066, 12);
  central.writeUInt16LE(0x5d48, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  central.writeUInt32LE(0x81a40020, 38);
  central.writeUInt32LE(0, 42);
  const directory = Buffer.concat([central, fileName]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(record.length, 16);

  return Buffer.concat([record, directory, end]);
}
