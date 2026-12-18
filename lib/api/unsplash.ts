import { apiKey } from "@/lib/storage/keys";
import { recordRequest } from "./usage";

const ACCESS_KEY = apiKey("unsplash");
const API = "https://api.unsplash.com";
const UTM = "utm_source=widget_box&utm_medium=referral";
const IMAGE_CACHE = "widget-box:photos";

export const UNSPLASH_ENABLED = Boolean(ACCESS_KEY);
export const UNSPLASH_HOME = `https://unsplash.com/?${UTM}`;
export const CUSTOM_TOPIC = "custom";

export const BACKDROP_TOPICS = [
  { value: "bo8jQKTaE0Y", label: "Wallpapers" },
  { value: "bo8jQKTaE0Y,6sMVjTLSkeQ,Fzo3zuOHN6w,M8jVbLbTRws", label: "Mix: wallpapers, nature, travel, architecture" },
  { value: "6sMVjTLSkeQ", label: "Nature" },
  { value: "bk0hPaquVeE", label: "Fall" },
  { value: "Fzo3zuOHN6w", label: "Travel" },
  { value: "M8jVbLbTRws", label: "Architecture" },
  { value: "xHxYTMHLgOc", label: "Street photography" },
  { value: "hmenvQhUmxM", label: "Film" },
  { value: "Jpg6Kidl-Hk", label: "Animals" },
  { value: "CDwuwXJAbEw", label: "3D renders" },
  { value: "qPYsDzvJOYc", label: "Experimental" },
  { value: "iUIsnVtjB0Y", label: "Textures" },
  { value: "upmleWZC83Y", label: "Patterns" },
  { value: "If65AuNOOxQ", label: "Illustrated wallpapers" },
  { value: "M4lsf7LQDRA", label: "Illustrated nature" },
  { value: CUSTOM_TOPIC, label: "Custom search…" },
];

export type UnsplashPhoto = {
  kind: "unsplash";
  id: string;
  raw: string;
  color: string;
  alt: string;
  location?: string;
  author: string;
  authorUrl: string;
  downloadUrl: string;
};

type ApiPhoto = {
  id: string;
  color: string | null;
  alt_description: string | null;
  urls: { raw: string };
  links: { download_location: string };
  user: { name: string; links: { html: string } };
  location?: { name: string | null };
};

const headers = () => ({ Authorization: `Client-ID ${ACCESS_KEY}`, "Accept-Version": "v1" });

export async function fetchPhotos(topic: string, query: string): Promise<UnsplashPhoto[]> {
  const filter =
    topic === CUSTOM_TOPIC ? `query=${encodeURIComponent(query || "landscape")}` : `topics=${topic}`;
  const res = await fetch(
    `${API}/photos/random?count=30&orientation=landscape&content_filter=high&${filter}`,
    { headers: headers() }
  );
  recordRequest("unsplash", res);
  if (!res.ok) throw new Error(`Unsplash responded ${res.status}`);
  const photos = (await res.json()) as ApiPhoto[];
  return photos.map((photo) => ({
    kind: "unsplash",
    id: photo.id,
    raw: photo.urls.raw,
    color: photo.color ?? "#1c1c1e",
    alt: photo.alt_description ?? "Photo from Unsplash",
    location: photo.location?.name ?? undefined,
    author: photo.user.name,
    authorUrl: `${photo.user.links.html}?${UTM}`,
    downloadUrl: photo.links.download_location,
  }));
}

export function trackDownload(photo: UnsplashPhoto): void {
  if (!ACCESS_KEY) return;
  fetch(photo.downloadUrl, { headers: headers() })
    .then((res) => recordRequest("unsplash", res))
    .catch(() => undefined);
}

export function photoPage(photo: UnsplashPhoto): string {
  return `https://unsplash.com/photos/${photo.id}?${UTM}`;
}

export type DownloadSize = "original" | "4k" | "screen";

export const DOWNLOAD_SIZES: { value: DownloadSize; label: string }[] = [
  { value: "original", label: "Original" },
  { value: "4k", label: "4K (3840 px wide)" },
  { value: "screen", label: "Fit this screen" },
];

export function downloadSrc(photo: UnsplashPhoto, size: DownloadSize): string {
  if (size === "original") return photo.raw;
  const url = new URL(photo.raw);
  url.searchParams.set("w", String(size === "4k" ? 3840 : Math.round(screen.width * devicePixelRatio)));
  url.searchParams.set("q", "90");
  url.searchParams.set("fm", "jpg");
  url.searchParams.set("fit", "max");
  return url.toString();
}

export async function downloadPhoto(photo: UnsplashPhoto, size: DownloadSize): Promise<void> {
  trackDownload(photo);
  const res = await fetch(downloadSrc(photo, size), { mode: "cors" });
  if (!res.ok) throw new Error(`Unsplash responded ${res.status}`);
  const blob = await res.blob();
  const extension = blob.type.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
  const author = photo.author.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${[author, photo.id, "unsplash"].filter(Boolean).join("-")}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

export function photoSrc(photo: UnsplashPhoto): string {
  const width = Math.min(3840, Math.ceil((screen.width * devicePixelRatio) / 640) * 640);
  const url = new URL(photo.raw);
  url.searchParams.set("w", String(width));
  url.searchParams.set("q", "80");
  url.searchParams.set("fm", "avif");
  url.searchParams.set("fit", "max");
  return url.toString();
}

async function cachedResponse(url: string): Promise<Response | null> {
  const cache = await caches.open(IMAGE_CACHE);
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) return null;
  await cache.put(url, res.clone());
  return res;
}

export async function loadImage(url: string): Promise<string | null> {
  try {
    const res = await cachedResponse(url);
    return res ? URL.createObjectURL(await res.blob()) : null;
  } catch {
    return null;
  }
}

export async function warmImage(url: string): Promise<void> {
  try {
    await cachedResponse(url);
  } catch {
    return;
  }
}

export async function pruneImages(keep: string[]): Promise<void> {
  try {
    const cache = await caches.open(IMAGE_CACHE);
    for (const request of await cache.keys()) {
      if (!keep.includes(request.url)) await cache.delete(request);
    }
  } catch {
    return;
  }
}

export async function imageCacheStats(): Promise<{ count: number; bytes: number }> {
  try {
    const cache = await caches.open(IMAGE_CACHE);
    const responses = await Promise.all((await cache.keys()).map((request) => cache.match(request)));
    const sizes = await Promise.all(
      responses.map(async (res) => {
        if (!res) return 0;
        const length = Number(res.headers.get("Content-Length"));
        return length > 0 ? length : (await res.blob()).size;
      })
    );
    return { count: sizes.length, bytes: sizes.reduce((sum, size) => sum + size, 0) };
  } catch {
    return { count: 0, bytes: 0 };
  }
}
