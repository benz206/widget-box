const DB_NAME = "widget-box";
const STORE = "uploads";
const MAX_EDGE = 3840;
const THUMB_WIDTH = 400;
const QUALITY = 0.9;

export type UploadPhoto = {
  kind: "upload";
  id: string;
  color: string;
  alt: string;
  addedAt: number;
  width: number;
  height: number;
};

type UploadBlobs = { full: Blob; thumb: Blob };
export type UploadPart = keyof UploadBlobs;

let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

async function transact(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<unknown> {
  const transaction = (await openDb()).transaction(STORE, mode);
  const request = run(transaction.objectStore(STORE));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function readUpload(id: string, part: UploadPart): Promise<Blob | null> {
  const saved = await transact("readonly", (store) => store.get(id));
  if (typeof saved !== "object" || saved === null || !(part in saved)) return null;
  const blob: unknown = Reflect.get(saved, part);
  return blob instanceof Blob ? blob : null;
}

export async function saveUpload(id: string, blobs: UploadBlobs): Promise<void> {
  await transact("readwrite", (store) => store.put(blobs, id));
}

export async function deleteUpload(id: string): Promise<void> {
  await transact("readwrite", (store) => store.delete(id));
}

function draw(bitmap: ImageBitmap, width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't resize images.");
  context.drawImage(bitmap, 0, 0, width, height);
  return { canvas, context };
}

function averageColor(context: OffscreenCanvasRenderingContext2D, width: number, height: number): string {
  const { data } = context.getImageData(0, 0, width, height);
  const sums = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    sums[0] += data[i];
    sums[1] += data[i + 1];
    sums[2] += data[i + 2];
  }
  const pixels = data.length / 4;
  return `#${sums.map((sum) => Math.round(sum / pixels).toString(16).padStart(2, "0")).join("")}`;
}

async function decodeImage(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} isn't an image this browser can open.`);
  }
}

export async function prepareUpload(file: File): Promise<{ photo: UploadPhoto; blobs: UploadBlobs }> {
  const bitmap = await decodeImage(file);
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const full =
      scale < 1 ? await draw(bitmap, width, height).canvas.convertToBlob({ type: "image/webp", quality: QUALITY }) : file;
    const thumbWidth = Math.min(THUMB_WIDTH, bitmap.width);
    const thumbHeight = Math.max(1, Math.round((bitmap.height * thumbWidth) / bitmap.width));
    const thumb = draw(bitmap, thumbWidth, thumbHeight);
    return {
      photo: {
        kind: "upload",
        id: `upload-${crypto.randomUUID()}`,
        color: averageColor(thumb.context, thumbWidth, thumbHeight),
        alt: file.name.replace(/\.[^.]+$/, "") || "Your photo",
        addedAt: Date.now(),
        width,
        height,
      },
      blobs: { full, thumb: await thumb.canvas.convertToBlob({ type: "image/webp", quality: QUALITY }) },
    };
  } finally {
    bitmap.close();
  }
}
