/**
 * Zero-dependency minimal PDF 1.4 writer wrapping high-res JPEG bytes (`/DCTDecode`)
 * into an adaptive single-page PDF document.
 */

const PAGE_MARGIN_PT = 24;
const MAX_CONTENT_PT = 1600;
const MIN_CONTENT_PT = 240;

const asciiEncoder = new TextEncoder();

function encodeAscii(text: string): Uint8Array {
  return asciiEncoder.encode(text);
}

function detectJpegColorSpace(jpegBytes: Uint8Array): "/DeviceRGB" | "/DeviceGray" {
  let i = 2;
  while (i + 9 < jpegBytes.length) {
    if (jpegBytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = jpegBytes[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const components = jpegBytes[i + 9];
      return components === 1 ? "/DeviceGray" : "/DeviceRGB";
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (i + 3 >= jpegBytes.length) break;
    const segLen = (jpegBytes[i + 2] << 8) | jpegBytes[i + 3];
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return "/DeviceRGB";
}

function computePageDimensions(
  pixelWidth: number,
  pixelHeight: number
): {
  contentW: number;
  contentH: number;
  pageW: number;
  pageH: number;
} {
  const safeW = Math.max(1, pixelWidth);
  const safeH = Math.max(1, pixelHeight);
  let contentW = safeW * 0.5;
  let contentH = safeH * 0.5;

  const maxSide = Math.max(contentW, contentH);
  if (maxSide > MAX_CONTENT_PT) {
    const scale = MAX_CONTENT_PT / maxSide;
    contentW *= scale;
    contentH *= scale;
  } else if (maxSide < MIN_CONTENT_PT) {
    const scale = MIN_CONTENT_PT / maxSide;
    contentW *= scale;
    contentH *= scale;
  }

  const roundedW = Number(contentW.toFixed(2));
  const roundedH = Number(contentH.toFixed(2));
  return {
    contentW: roundedW,
    contentH: roundedH,
    pageW: Number((roundedW + PAGE_MARGIN_PT * 2).toFixed(2)),
    pageH: Number((roundedH + PAGE_MARGIN_PT * 2).toFixed(2)),
  };
}

export function buildPdfFromJpeg(
  jpegBytes: Uint8Array,
  pixelWidth: number,
  pixelHeight: number
): Uint8Array {
  if (jpegBytes.length === 0) {
    throw new Error("Empty JPEG payload for PDF export.");
  }

  const { contentW, contentH, pageW, pageH } = computePageDimensions(pixelWidth, pixelHeight);
  const colorSpace = detectJpegColorSpace(jpegBytes);

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLength = 0;

  const pushBytes = (bytes: Uint8Array): void => {
    chunks.push(bytes);
    byteLength += bytes.length;
  };

  const pushText = (text: string): void => {
    pushBytes(encodeAscii(text));
  };

  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]));
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  offsets.push(byteLength);
  pushText("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  offsets.push(byteLength);
  pushText("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  offsets.push(byteLength);
  pushText(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(byteLength);
  pushText(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(pixelWidth)} /Height ${Math.round(pixelHeight)} /ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushText("\nendstream\nendobj\n");

  const streamText = `q ${contentW} 0 0 ${contentH} ${PAGE_MARGIN_PT} ${PAGE_MARGIN_PT} cm /Im0 Do Q`;
  const streamBytes = encodeAscii(streamText);
  offsets.push(byteLength);
  pushText(`5 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
  pushBytes(streamBytes);
  pushText("\nendstream\nendobj\n");

  const xrefOffset = byteLength;
  const xrefLines = [`xref\n0 ${offsets.length}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushText(xrefLines.join(""));

  pushText(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const output = new Uint8Array(byteLength);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}
