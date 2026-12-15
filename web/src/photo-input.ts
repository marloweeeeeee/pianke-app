// Match journal's upload limits. Only original HEIC/JPG/PNG or a locally rendered
// still image crosses the network, and only after the user presses Publish.
const MiB = 1024 * 1024;
export const totalLimit = 63 * MiB;
const fileLimit = 12 * MiB;
const maxVoice = 44 + 180 * 32000;
export const totalError = (n: number) =>
  "照片和录音合计 " + (n / MiB).toFixed(1) + " MiB，请减少照片或分开发。";

async function format(file: File) {
  const b = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const head = String.fromCharCode(...b);
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP")
    return "image/webp";
  if (head.startsWith("GIF8")) return "image/gif";
  if (head.startsWith("BM")) return "image/bmp";
  if (head.slice(4, 8) === "ftyp") {
    if (/avif|avis/.test(head)) return "image/avif";
    if (/hei[cxs]|hev[cx]|mif1|msf1|hevm|hevs/.test(head)) return "image/heic";
  }
  // Only magic bytes permit original uploads. The MIME hint below is for
  // the browser decoder alone. Even SVG is rasterized in an isolated <img>.
  if (file.type === "image/jpeg" || file.type === "image/png") return "";
  return file.type.startsWith("image/") ? file.type : "";
}

type Source = HTMLImageElement | ImageBitmap;
async function render(
  source: Source,
  width: number,
  height: number,
  limit: number,
  keepAlpha: boolean,
) {
  const canvas = document.createElement("canvas");
  try {
    // Keep each canvas within mobile Safari's area limit. Release it before
    // processing the next photo, including on failed encodes.
    for (const side of [2560, 2048, 1280]) {
      const scale = Math.min(1, side / Math.max(width, height));
      canvas.width = Math.max(1, Math.floor(width * scale));
      canvas.height = Math.max(1, Math.floor(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      const encode = (mime: string) =>
        new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, mime, 0.88),
        );
      let lossless: Blob | null = null;
      if (keepAlpha) {
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        const png = await encode("image/png");
        if (png?.size && png.size <= limit) {
          const pixels = ctx.getImageData(
            0,
            0,
            canvas.width,
            canvas.height,
          ).data;
          for (let i = 3; i < pixels.length; i += 4)
            if (pixels[i] !== 255)
              return new File([png], "photo.png", { type: "image/png" });
          lossless = png;
        }
      }
      if (!keepAlpha) ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      else if (!lossless) {
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      const blob = await encode("image/jpeg");
      if (lossless && (!blob || lossless.size <= blob.size))
        return new File([lossless], "photo.png", { type: "image/png" });
      if (blob?.type === "image/jpeg" && blob.size && blob.size <= limit)
        return new File([blob], "photo.jpg", { type: blob.type });
    }
    throw new Error("encode");
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// Preserve JPEG gain maps rather than flattening them through Canvas.
// Check the bounded APP header region for Apple, Adobe and ISO markers.
async function gainMap(file: File) {
  const head = new TextDecoder("latin1").decode(
    await file.slice(0, 256 * 1024).arrayBuffer(),
  );
  return /gainmap|hdr-gain|hdrgm:|urn:iso:std:iso:ts:21496/i.test(head);
}
export type Prepared = { file: File; converted: boolean; display?: File };
async function prepare(file: File, limit: number): Promise<Prepared> {
  const mime = await format(file);
  const src = URL.createObjectURL(file.slice(0, file.size, mime));
  const img = new Image();
  let bitmap: ImageBitmap | undefined;
  try {
    img.src = src;

    try {
      await img.decode();
    } catch {
      if (mime !== "image/heic" && mime !== "image/heif")
        throw new Error("decode");
      // Same-origin lazy chunk, no external conversion service or unsafe-eval.
      const { heicTo } = await import("heic-to/csp");
      let timer = 0;
      try {
        bitmap = await Promise.race([
          heicTo({ blob: file, type: "bitmap" }),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(
              () => reject(new Error("decode timeout")),
              45000,
            );
          }),
        ]);
      } finally {
        window.clearTimeout(timer);
      }
    }
    const width = bitmap?.width ?? img.naturalWidth,
      height = bitmap?.height ?? img.naturalHeight;
    if (!width || !height) throw new Error("empty");
    if (
      file.size <= limit &&
      width * height <= 25000000 &&
      (mime === "image/heic" ||
        (mime === "image/jpeg" && (await gainMap(file))))
    ) {
      const name = mime === "image/heic" ? "photo.heic" : "photo.jpg";
      return {
        file: new File([file], name, { type: mime }),
        converted: false,
        display: bitmap
          ? await render(bitmap, width, height, limit, false)
          : undefined,
      };
    }
    const fits =
      ["image/jpeg", "image/png"].includes(mime) &&
      Math.max(width, height) <= 2560 &&
      file.size <= limit;
    let copy: File | undefined;
    if (!fits || file.size > 300 * 1024) {
      copy = await render(
        bitmap ?? img,
        width,
        height,
        limit - 512,
        !["image/jpeg", "image/heic", "image/heif"].includes(mime),
      );
    }
    if (!copy || (fits && file.size <= copy.size + 512)) {
      const name =
        file.name && new TextEncoder().encode(file.name).length <= 512
          ? file.name
          : mime === "image/jpeg"
            ? "photo.jpg"
            : "photo.png";
      return {
        file:
          file.type === mime && name === file.name
            ? file
            : new File([file], name, { type: mime }),
        converted: false,
      };
    }
    const { preserveCapture } = await import("./photo-metadata");
    return {
      file: await preserveCapture(file, mime, copy),
      converted: true,
    };
  } finally {
    bitmap?.close();
    img.removeAttribute("src");
    URL.revokeObjectURL(src);
  }
}

export async function preparePhotos(
  files: File[],
  offset: number,
  photoBytes: number,
  complete: (item?: Prepared) => void,
  stopped: () => boolean,
) {
  const problems: string[] = [];
  let accepted = 0;
  // Leave space for a recording and later selections. Share the remaining
  // budget when a large batch cannot fit, without recompressing small files.
  let remaining = totalLimit - maxVoice - photoBytes;
  for (const [i, file] of files.entries()) {
    if (stopped()) break;
    const label = "本次第 " + (i + 1) + " 张";
    if (!file.size || file.size > 64 * MiB) {
      problems.push(
        label + (!file.size ? "为空。" : "超过 64 MiB，无法在本机处理。"),
      );
      complete();
      continue;
    }
    try {
      const slots = files.length - i;
      const free = remaining - (9 - offset - accepted - slots) * MiB;
      const demand = files
        .slice(i)
        .reduce((n, f) => n + Math.min(f.size, fileLimit), 0);
      const budget = Math.min(
        fileLimit,
        free - (slots - 1) * MiB,
        demand <= free ? free : Math.floor(free / slots),
      );
      const item = await prepare(file, budget);
      accepted++;
      complete(item);
      remaining -= item.file.size;
    } catch {
      complete();
      problems.push(label + "无法读取，请重新选择或换一张。");
    }
  }
  return problems.join(" ");
}
