import { parse } from "exifr";

async function read(file: File, mime: string) {
  const options = {
    reviveValues: false,
    translateValues: false,
    silentErrors: true,
  };
  // WebP stores either raw TIFF or an Exif-prefixed TIFF in a RIFF chunk.
  if (mime === "image/webp") {
    const view = new DataView(await file.arrayBuffer());
    for (let p = 12; p + 8 <= view.byteLength;) {
      const length = view.getUint32(p + 4, true);
      if (length > view.byteLength - p - 8) break;
      if (view.getUint32(p) === 0x45584946 && length >= 8) {
        const offset = view.getUint32(p + 8) === 0x45786966 ? 6 : 0;
        return parse(
          view.buffer.slice(p + 8 + offset, p + 8 + length),
          options,
        );
      }
      p += 8 + length + (length % 2);
    }
    return undefined;
  }
  const tags = await parse(file, options).catch(() => undefined);
  if (
    tags?.DateTimeOriginal ||
    tags?.GPSLatitude ||
    !["image/heic", "image/heif", "image/avif"].includes(mime)
  )
    return tags;
  // Some HEIF encoders prefix TIFF with Exif + two nulls. Older readers
  // miss this offset. Only try a bounded TIFF block with a valid endian mark.
  const bytes = new Uint8Array(await file.arrayBuffer());
  for (let i = bytes.indexOf(69); i >= 0; i = bytes.indexOf(69, i + 1)) {
    if (
      bytes[i + 1] !== 120 ||
      bytes[i + 2] !== 105 ||
      bytes[i + 3] !== 102 ||
      bytes[i + 4] ||
      bytes[i + 5]
    )
      continue;
    const start = i + 6;
    if (
      ![0x49492a00, 0x4d4d002a].includes(
        new DataView(bytes.buffer).getUint32(start),
      )
    )
      continue;
    return parse(bytes.slice(start, start + 65536), options);
  }
  return tags;
}

// Build a fresh TIFF. Never copy the original thumbnail, camera serial or
// orientation (the browser has already oriented the pixels).
function tiff(tags: Record<string, unknown>) {
  const bytes = new Uint8Array(256),
    view = new DataView(bytes.buffer);
  const short = (p: number, n: number) => view.setUint16(p, n, true);
  const long = (p: number, n: number) => view.setUint32(p, n, true);
  bytes.set([73, 73, 42, 0, 8]);
  // Reserve space for root (2 entries), Exif (3), GPS (4), incl. next pointers.
  const root = 8,
    exif = 40,
    gps = 88;
  let next = 144;
  function entry(dir: number, id: number, type: number, count: number) {
    const n = view.getUint16(dir, true),
      p = dir + 2 + n * 12;
    short(dir, n + 1);
    short(p, id);
    short(p + 2, type);
    long(p + 4, count);
    return p + 8;
  }
  function ascii(dir: number, id: number, value: string) {
    const size = value.length + 1,
      p = entry(dir, id, 2, size);
    if (size > 4) long(p, next);
    bytes.set(new TextEncoder().encode(value), size > 4 ? next : p);
    if (size > 4) next += size + (size % 2);
  }
  const date = String(tags.DateTimeOriginal ?? tags.CreateDate);
  if (/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(date)) {
    long(entry(root, 0x8769, 4, 1), exif);
    ascii(exif, 0x9003, date);
    const zone = String(
      tags.DateTimeOriginal
        ? tags.OffsetTimeOriginal
        : tags.OffsetTimeDigitized,
    );
    if (/^[+-]\d\d:\d\d$/.test(zone)) ascii(exif, 0x9011, zone);
    const sub = String(tags.SubSecTimeOriginal);
    if (/^\d{1,9}$/.test(sub)) ascii(exif, 0x9291, sub);
  }
  function coordinate(id: number, value: number, ref: string) {
    ascii(gps, id, ref);
    long(entry(gps, id + 1, 5, 3), next);
    const ticks = Math.round(Math.abs(value) * 3600e6);
    for (const [num, den] of [
      [Math.floor(ticks / 3600e6), 1],
      [Math.floor(ticks / 60e6) % 60, 1],
      [ticks % 60e6, 1e6],
    ]) {
      long(next, num);
      long(next + 4, den);
      next += 8;
    }
  }
  const { latitude, longitude } = tags;
  if (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  ) {
    long(entry(root, 0x8825, 4, 1), gps);
    coordinate(1, latitude, latitude < 0 ? "S" : "N");
    coordinate(3, longitude, longitude < 0 ? "W" : "E");
  }
  return bytes[root] ? bytes.slice(0, next) : undefined;
}

export async function preserveCapture(file: File, mime: string, copy: File) {
  try {
    const data = tiff((await read(file, mime)) ?? {});
    if (!data) return copy;
    const make = (parts: BlobPart[]) =>
      new File(parts, copy.name, { type: copy.type });
    if (copy.type === "image/jpeg") {
      const size = data.length + 8;
      return make([
        copy.slice(0, 2),
        Uint8Array.of(255, 225, size >> 8, size & 255, 69, 120, 105, 102, 0, 0),
        data,
        copy.slice(2),
      ]);
    }
    // PNG eXIf goes after IHDR, with CRC over chunk type and contents.
    const chunk = new Uint8Array(data.length + 12),
      view = new DataView(chunk.buffer);
    view.setUint32(0, data.length);
    chunk.set([101, 88, 73, 102], 4);
    chunk.set(data, 8);
    let crc = -1;
    for (const b of chunk.subarray(4, -4)) {
      crc ^= b;
      for (let i = 0; i < 8; i++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    view.setUint32(chunk.length - 4, ~crc);
    return make([copy.slice(0, 33), chunk, copy.slice(33)]);
  } catch {
    // Broken or absent metadata must not prevent posting a readable image.
    return copy;
  }
}
