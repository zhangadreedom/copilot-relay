import type { Attachment } from "./types";

/**
 * Service Bus caps a message at 262144 bytes (measured, standard tier).
 * base64 inflates by 4/3, and the JSON envelope plus prompt text need room,
 * so an image gets ~150KB of real bytes before it stops fitting.
 */
export const IMAGE_BUDGET_BYTES = 150 * 1024;
/**
 * Cap the WIDTH, not the longest edge. Text legibility tracks characters per
 * line, so a tall scrolling screenshot must keep its width — shrinking a
 * 1400x9000 capture by its longest edge yields a 249px-wide strip that fits
 * the budget while being completely unreadable.
 */
const MAX_WIDTH = 1600;
/** Canvas dimensions are capped by the browser; stay well inside it. */
const MAX_HEIGHT = 12000;
const QUALITY_STEPS = [0.86, 0.78, 0.7, 0.6, 0.5, 0.42];

function loadBitmap(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("这个文件不是能识别的图片格式"));
    };
    img.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function fmtKb(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${Math.round(bytes / 1024)}KB`;
}

/**
 * Downscale then step quality down until the image fits the wire budget.
 * Returns an attachment even when it does not fit, flagged so the UI can
 * offer a way out instead of silently shipping something unreadable.
 */
export async function prepareImage(file: File): Promise<Attachment> {
  const img = await loadBitmap(file);
  const scale = Math.min(1, MAX_WIDTH / img.width, MAX_HEIGHT / img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持 canvas，无法压缩图片");
  ctx.drawImage(img, 0, 0, w, h);

  const type = "image/webp";
  let best: Blob | null = null;
  let usedQuality = QUALITY_STEPS[0];

  for (const q of QUALITY_STEPS) {
    const blob = await toBlob(canvas, type, q);
    if (!blob) continue;
    best = blob;
    usedQuality = q;
    if (blob.size <= IMAGE_BUDGET_BYTES) break;
  }
  if (!best) throw new Error("压缩失败，请换一张图片");

  const overBudget = best.size > IMAGE_BUDGET_BYTES;
  const scaled = scale < 1;
  const note = overBudget
    ? `${img.width}×${img.height}，压到底仍有 ${fmtKb(best.size)}`
    : `${scaled ? `缩到 ${w}×${h} · ` : ""}WebP q${usedQuality.toFixed(2)}`;

  return {
    id: crypto.randomUUID(),
    name: file.name || `截图 ${new Date().toLocaleString("zh-CN", { hour12: false }).slice(5)}`,
    blob: best,
    url: URL.createObjectURL(best),
    mimeType: type,
    bytes: best.size,
    originalBytes: file.size,
    width: w,
    height: h,
    overBudget,
    note
  };
}

export function formatBytes(bytes: number): string {
  return fmtKb(bytes);
}
