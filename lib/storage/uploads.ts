const DB_NAME = "widget-box";
const STORE = "uploads";
const MAX_EDGE = 3840;
const THUMB_WIDTH = 400;
const QUALITY = 0.9;
const MAX_MB = 40;
const NEUTRAL_COLOR = "#1c1c1e";

export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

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

const isUploadBlobs = (value: unknown): value is UploadBlobs =>
  typeof value === "object" &&
  value !== null &&
  "full" in value &&
  value.full instanceof Blob &&
  "thumb" in value &&
  value.thumb instanceof Blob;

let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        opening = null;
      };
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
    request.onblocked = () => {
      opening = null;
      reject(new Error("Your photos are locked by another Widget Box tab. Close it and try again."));
    };
  });
  return opening;
}

async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await openDb()).transaction(STORE, mode);
  const request = run(transaction.objectStore(STORE));
  return new Promise((resolve, reject) => {
    const fail = () =>
      reject(new Error("This browser couldn't read or save your photos.", { cause: transaction.error ?? request.error }));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = fail;
    transaction.onabort = fail;
  });
}

export async function uploadUrl(id: string, part: UploadPart): Promise<string | null> {
  const saved: unknown = await transact("readonly", (store) => store.get(id));
  return isUploadBlobs(saved) ? URL.createObjectURL(saved[part]) : null;
}

export async function saveUpload(id: string, blobs: UploadBlobs): Promise<void> {
  await transact("readwrite", (store) => store.put(blobs, id));
}

export async function deleteUpload(id: string): Promise<void> {
  await transact("readwrite", (store) => store.delete(id));
}

export async function pruneUploads(isKept: (id: string) => boolean): Promise<void> {
  if (!(await indexedDB.databases()).some((db) => db.name === DB_NAME)) return;
  const keys = await transact("readonly", (store) => store.getAllKeys());
  const orphans = keys.filter((key) => typeof key !== "string" || !isKept(key));
  await Promise.all(orphans.map((key) => transact("readwrite", (store) => store.delete(key))));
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
  let opacity = 0;
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    sums[0] += data[i] * alpha;
    sums[1] += data[i + 1] * alpha;
    sums[2] += data[i + 2] * alpha;
    opacity += alpha;
  }
  if (opacity === 0) return NEUTRAL_COLOR;
  return `#${sums.map((sum) => Math.round(sum / opacity).toString(16).padStart(2, "0")).join("")}`;
}

async function decodeImage(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file);
  } catch {
    throw new Error(`${file.name} isn't an image this browser can open.`);
  }
}

export async function prepareUpload(file: File): Promise<{ photo: UploadPhoto; blobs: UploadBlobs }> {
  if (!UPLOAD_TYPES.includes(file.type)) throw new Error(`${file.name} isn't a JPEG, PNG, WebP, or AVIF image.`);
  if (file.size > MAX_MB * 1_048_576) throw new Error(`${file.name} is over the ${MAX_MB} MB limit.`);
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
