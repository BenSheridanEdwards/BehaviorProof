import { crc32, deflateRawSync } from "node:zlib";

// Zip archives built byte by byte, so each hostile case in the results file
// contract (.agents/ARCHITECTURE.md, "The results file") is exact. Shared by
// test/results.test.ts and the synthetic results states.

export type Entry = {
  name: string;
  data: Buffer;
  method?: 0 | 8;
  flags?: number;
  versionMadeBy?: number;
  externalAttributes?: number;
  // Lies a hostile archive can tell.
  declaredSize?: number;
  crc?: number;
  localName?: string;
  dataDescriptor?: boolean;
};

/** A zip archive built byte by byte, so each hostile case is exact. */
export function zip(entries: Entry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const method = entry.method ?? 8;
    const descriptor = entry.dataDescriptor ?? false;
    const flags = (entry.flags ?? 0) | (descriptor ? 0x8 : 0) | 0x800;
    const compressed = method === 8 ? deflateRawSync(entry.data) : entry.data;
    const crc = entry.crc ?? crc32(entry.data);
    const size = entry.declaredSize ?? entry.data.length;
    const name = Buffer.from(entry.name, "utf8");
    const localName = Buffer.from(entry.localName ?? entry.name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(descriptor ? 0 : crc, 14);
    local.writeUInt32LE(descriptor ? 0 : compressed.length, 18);
    local.writeUInt32LE(descriptor ? 0 : size, 22);
    local.writeUInt16LE(localName.length, 26);
    const trailer = descriptor ? Buffer.alloc(16) : Buffer.alloc(0);

    if (descriptor) {
      trailer.writeUInt32LE(0x08074b50, 0);
      trailer.writeUInt32LE(crc, 4);
      trailer.writeUInt32LE(compressed.length, 8);
      trailer.writeUInt32LE(size, 12);
    }

    const record = Buffer.concat([local, localName, compressed, trailer]);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(entry.versionMadeBy ?? 0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(
      entry.externalAttributes ?? (0o100644 << 16) >>> 0,
      38,
    );
    central.writeUInt32LE(offset, 42);
    locals.push(record);
    centrals.push(Buffer.concat([central, name]));
    offset += record.length;
  }

  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, directory, end]);
}
