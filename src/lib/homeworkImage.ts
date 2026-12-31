/** Full-width, overlapping sections preserve table columns and question context. */
export function getHomeworkReadingRegions() {
  return [0, 30, 60].map(y => ({ x: 0, y, width: 100, height: 40 }));
}

/** Avoid artificial upscaling; bound payloads while retaining text detail. */
export function getHomeworkImageSize(width: number, height: number, maxSide = 2400) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Client preflight only; the API independently validates actual image data.
export const HOMEWORK_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";
export function homeworkImageSelectionError(file: {type:string;size:number}):string|null {
  if (!HOMEWORK_IMAGE_ACCEPT.split(",").includes(file.type)) return "Choose a PNG, JPEG, WebP or GIF image. For a PDF or another format, take a screenshot of the problem or paste its text.";
  if (!Number.isFinite(file.size)||file.size<=0) return "This image is empty. Choose another image or paste the problem text.";
  return null;
}
