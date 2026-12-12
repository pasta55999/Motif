export interface PreparedImage {
  base64: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  previewDataUrl: string;
}

/**
 * Resize and compress a captured camera frame or uploaded photo/screenshot
 * so Oriane + Gemini receive a crisp image well under payload limits,
 * and Convex only stores a lightweight preview thumbnail when saved.
 */
export async function compressImageFromBlob(
  blob: Blob,
  maxEdge = 1024,
  quality = 0.82
): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const fullDataUrl = canvas.toDataURL("image/jpeg", quality);
  const base64 = fullDataUrl.split(",")[1];

  // Small editorial preview thumbnail (~240px)
  const thumbScale = Math.min(1, 280 / Math.max(w, h));
  const thumbCanvas = document.createElement("canvas");
  thumbCanvas.width = Math.max(1, Math.round(w * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(h * thumbScale));
  const tctx = thumbCanvas.getContext("2d");
  tctx?.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const previewDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.72);

  return {
    base64,
    mediaType: "image/jpeg",
    previewDataUrl,
  };
}

export function captureVideoFrame(
  video: HTMLVideoElement,
  maxEdge = 1024,
  quality = 0.84
): PreparedImage {
  const vw = video.videoWidth || 1080;
  const vh = video.videoHeight || 1440;
  const scale = Math.min(1, maxEdge / Math.max(vw, vh));
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable.");
  ctx.drawImage(video, 0, 0, w, h);

  const fullDataUrl = canvas.toDataURL("image/jpeg", quality);
  const base64 = fullDataUrl.split(",")[1];

  const thumbScale = Math.min(1, 280 / Math.max(w, h));
  const thumbCanvas = document.createElement("canvas");
  thumbCanvas.width = Math.max(1, Math.round(w * thumbScale));
  thumbCanvas.height = Math.max(1, Math.round(h * thumbScale));
  const tctx = thumbCanvas.getContext("2d");
  tctx?.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const previewDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.72);

  return {
    base64,
    mediaType: "image/jpeg",
    previewDataUrl,
  };
}
