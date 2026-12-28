// The plainest zip there is: every file stored as it is, with no compression.
// A pass is a few kilobytes of PNGs, which don't get smaller, and a fixed date
// means the same files always make the same bytes. Names are plain ASCII with
// forward slashes, and there are no folder entries or extra fields. The layout
// is PKWARE's APPNOTE.TXT, sections 4.3.7, 4.3.12 and 4.3.16.
import { crc32 } from "node:zlib";

/** Zip 1.0, which is all a stored file needs. */
const VERSION = 10;
/** January 1, 1980, the first day a zip can say, at midnight. */
const DATE = (1 << 5) | 1;

export function storedZip(files: { name: string; data: Buffer }[]): Buffer {
  const contents: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name: fileName, data } of files) {
    const name = Buffer.from(fileName, "ascii");
    // The part a file's own header and its line in the directory share: version to extra field length.
    const about = Buffer.alloc(26);
    about.writeUInt16LE(VERSION, 0);
    about.writeUInt16LE(DATE, 8); // flags, method and time before it stay 0
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14); // compressed
    about.writeUInt32LE(data.length, 18); // and not
    about.writeUInt16LE(name.length, 22);

    const header = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), about, name]);
    contents.push(header, data);

    const madeBy = Buffer.alloc(2);
    madeBy.writeUInt16LE(VERSION);
    const where = Buffer.alloc(14); // comment length, disk and attributes stay 0
    where.writeUInt32LE(offset, 10);
    directory.push(Buffer.from("PK\x01\x02", "latin1"), madeBy, about, where, name);
    offset += header.length + data.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...contents, listing, end]);
}
