import { useEffect, useRef, useState } from "react";
import Icon from "./ui/Icon";
import { buttonClass } from "./ui/Button";
import {
  BACKDROP_TOPICS,
  CUSTOM_TOPIC,
  DOWNLOAD_SIZES,
  downloadPhoto,
  downloadSrc,
  fetchPhotos,
  loadImage,
  photoPage,
  photoSrc,
  pruneImages,
  trackDownload,
  UNSPLASH_ENABLED,
  UNSPLASH_HOME,
  warmImage,
  type DownloadSize,
  type UnsplashPhoto,
} from "@/lib/api/unsplash";
import { CORNER_VISIBILITIES, type CornerVisibility } from "@/lib/storage/dashboard";
import { deleteUpload, prepareUpload, pruneUploads, saveUpload, uploadUrl, type UploadPhoto } from "@/lib/storage/uploads";

const SETTINGS_KEY = "widget-box:backdrop-settings";
const DECK_KEY = "widget-box:backdrop-deck";
const CHANGED_EVENT = "widget-box:backdrop-changed";
const NEXT_EVENT = "widget-box:backdrop-next";
const SHOW_EVENT = "widget-box:backdrop-show";
const REFRESH_EVENT = "widget-box:backdrop-refresh";
const DECK_EVENT = "widget-box:backdrop-deck-changed";
const MY_PHOTOS_KEY = "widget-box:backdrop-favorites";
const MY_PHOTOS_EVENT = "widget-box:backdrop-favorites-changed";
const MY_PHOTOS_SOURCE = "favorites";
const REFILL_BELOW = 5;
const RETRY_MS = 60_000;
const MAX_RETRY_MS = 1_800_000;
const CACHED_AHEAD = 2;
const PARALLAX_PX = 14;

const FREQUENCY_MS = { quarter: 900_000, hour: 3_600_000, day: 86_400_000 };
type Frequency = keyof typeof FREQUENCY_MS;
type Motion = "still" | "drift" | "parallax";

export type BackdropPhoto = UnsplashPhoto | UploadPhoto;

type CreditVisibility = Exclude<CornerVisibility, "hidden">;

export const CREDIT_VISIBILITIES: { value: CreditVisibility; label: string }[] = CORNER_VISIBILITIES.flatMap((option) =>
  option.value === "hidden" ? [] : [{ value: option.value, label: option.label }]
);

export const BACKDROP_FREQUENCIES: { value: Frequency; label: string }[] = [
  { value: "quarter", label: "Every 15 minutes" },
  { value: "hour", label: "Every hour" },
  { value: "day", label: "Every day" },
];

export const BACKDROP_MOTIONS: { value: Motion; label: string }[] = [
  { value: "parallax", label: "Drift and follow the pointer" },
  { value: "drift", label: "Slow drift" },
  { value: "still", label: "Still" },
];

export type BackdropSettings = {
  topic: string;
  query: string;
  frequency: Frequency;
  motion: Motion;
  dim: number;
  blur: number;
  credit: CreditVisibility;
  myPhotosOnly: boolean;
  downloadSize: DownloadSize;
  cardFavorite: boolean;
  cardNext: boolean;
  cardDownload: boolean;
  cardOpen: boolean;
};

const DEFAULT_SETTINGS: BackdropSettings = {
  topic: BACKDROP_TOPICS[0].value,
  query: "",
  frequency: "quarter",
  motion: "parallax",
  dim: 0,
  blur: 0,
  credit: "faint",
  myPhotosOnly: false,
  downloadSize: "original",
  cardFavorite: true,
  cardNext: true,
  cardDownload: true,
  cardOpen: true,
};

function readCredit(saved: unknown): CreditVisibility {
  switch (saved) {
    case "always":
    case "shown":
      return "always";
    case "faint":
    case "hover":
    case "hidden":
      return "faint";
    default:
      return DEFAULT_SETTINGS.credit;
  }
}

const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

function readSettings(): BackdropSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    return {
      topic: BACKDROP_TOPICS.some((t) => t.value === saved.topic) ? saved.topic : DEFAULT_SETTINGS.topic,
      query: typeof saved.query === "string" ? saved.query : "",
      frequency: saved.frequency in FREQUENCY_MS ? saved.frequency : DEFAULT_SETTINGS.frequency,
      motion: BACKDROP_MOTIONS.some((m) => m.value === saved.motion) ? saved.motion : DEFAULT_SETTINGS.motion,
      dim: clamp(saved.dim, 0, 80, DEFAULT_SETTINGS.dim),
      blur: clamp(saved.blur, 0, 24, DEFAULT_SETTINGS.blur),
      credit: readCredit(saved.credit),
      myPhotosOnly:
        typeof saved.myPhotosOnly === "boolean"
          ? saved.myPhotosOnly
          : saved.favoritesOnly === true || saved.topic === MY_PHOTOS_SOURCE,
      downloadSize: DOWNLOAD_SIZES.some((d) => d.value === saved.downloadSize) ? saved.downloadSize : DEFAULT_SETTINGS.downloadSize,
      cardFavorite: saved.cardFavorite !== false,
      cardNext: saved.cardNext !== false,
      cardDownload: saved.cardDownload !== false,
      cardOpen: saved.cardOpen !== false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function useBackdropSettings() {
  const [settings, setSettings] = useState(readSettings);
  useEffect(() => {
    const sync = () => setSettings(readSettings());
    window.addEventListener(CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = (patch: Partial<BackdropSettings>) => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...readSettings(), ...patch }));
    } catch {
      return;
    }
    window.dispatchEvent(new Event(CHANGED_EVENT));
  };
  return [settings, update] as const;
}

export function showNextPhoto() {
  window.dispatchEvent(new Event(NEXT_EVENT));
}

export function refreshPhotos() {
  window.dispatchEvent(new Event(REFRESH_EVENT));
}

export function showPhoto(photo: BackdropPhoto) {
  window.dispatchEvent(new CustomEvent(SHOW_EVENT, { detail: photo }));
}

type Failure = { message: string; at: number; attempts: number };

type Deck = {
  source: string;
  current: BackdropPhoto | null;
  shownAt: number;
  queue: BackdropPhoto[];
  failure: Failure | null;
};

type SourceSettings = Pick<BackdropSettings, "topic" | "query" | "myPhotosOnly">;

const sourceOf = (settings: SourceSettings) =>
  !UNSPLASH_ENABLED || settings.myPhotosOnly
    ? MY_PHOTOS_SOURCE
    : settings.topic === CUSTOM_TOPIC ? `query:${settings.query.trim().toLowerCase()}` : settings.topic;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function parsePhoto(value: unknown): BackdropPhoto | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.color) || !isText(value.alt)) return null;
  const { id, color, alt } = value;
  const kind = value.kind ?? "unsplash";
  if (kind === "upload") {
    const { addedAt, width, height } = value;
    if (!isNumber(addedAt) || !isNumber(width) || !isNumber(height)) return null;
    return { kind, id, color, alt, addedAt, width, height };
  }
  if (kind !== "unsplash") return null;
  const { raw, author, authorUrl, downloadUrl, location } = value;
  if (!isText(raw) || !isText(author) || !isText(authorUrl) || !isText(downloadUrl)) return null;
  return { kind, id, color, alt, raw, author, authorUrl, downloadUrl, ...(isText(location) && { location }) };
}

const parsePhotos = (values: unknown[]) => values.flatMap((value) => parsePhoto(value) ?? []);

function parseFailure(value: unknown): Failure | null {
  if (!isRecord(value) || !isText(value.message) || !isNumber(value.at) || !isNumber(value.attempts)) return null;
  return { message: value.message, at: value.at, attempts: value.attempts };
}

const emptyDeck = (source: string): Deck => ({ source, current: null, shownAt: 0, queue: [], failure: null });

function readDeck(source: string): Deck {
  try {
    const deck: unknown = JSON.parse(localStorage.getItem(DECK_KEY) ?? "null");
    if (isRecord(deck) && deck.source === source && Array.isArray(deck.queue)) {
      return {
        source,
        current: parsePhoto(deck.current),
        shownAt: isNumber(deck.shownAt) ? deck.shownAt : 0,
        queue: parsePhotos(deck.queue),
        failure: parseFailure(deck.failure),
      };
    }
  } catch {
    try {
      localStorage.removeItem(DECK_KEY);
    } catch {
      return emptyDeck(source);
    }
  }
  return emptyDeck(source);
}

function writeDeck(deck: Deck) {
  try {
    localStorage.setItem(DECK_KEY, JSON.stringify(deck));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(DECK_EVENT));
}

export function useDeck(): Deck {
  const [deck, setDeck] = useState(() => readDeck(sourceOf(readSettings())));
  useEffect(() => {
    const sync = () => setDeck(readDeck(sourceOf(readSettings())));
    window.addEventListener(DECK_EVENT, sync);
    window.addEventListener(CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener(DECK_EVENT, sync);
      window.removeEventListener(CHANGED_EVENT, sync);
    };
  }, []);
  return deck;
}

function readMyPhotos(): BackdropPhoto[] {
  try {
    const photos: unknown = JSON.parse(localStorage.getItem(MY_PHOTOS_KEY) ?? "[]");
    return Array.isArray(photos) ? parsePhotos(photos) : [];
  } catch {
    return [];
  }
}

function writeMyPhotos(photos: BackdropPhoto[]) {
  localStorage.setItem(MY_PHOTOS_KEY, JSON.stringify(photos));
  window.dispatchEvent(new Event(MY_PHOTOS_EVENT));
}

export function toggleFavorite(photo: UnsplashPhoto) {
  const photos = readMyPhotos();
  const next = photos.some((p) => p.id === photo.id)
    ? photos.filter((p) => p.id !== photo.id)
    : [photo, ...photos];
  try {
    writeMyPhotos(next);
  } catch {
    return;
  }
}

const isQuotaError = (error: unknown) =>
  error instanceof Error && error.cause instanceof DOMException && error.cause.name === "QuotaExceededError";

export async function addUpload(file: File): Promise<void> {
  const { photo, blobs } = await prepareUpload(file);
  if (!readMyPhotos().some((p) => p.kind === "upload")) void navigator.storage.persist().catch(() => false);
  try {
    await saveUpload(photo.id, blobs);
  } catch (error) {
    throw new Error(
      isQuotaError(error) ? `There isn't enough storage space to save ${file.name}.` : `${file.name} couldn't be saved.`,
      { cause: error }
    );
  }
  try {
    writeMyPhotos([photo, ...readMyPhotos()]);
  } catch (error) {
    await deleteUpload(photo.id).catch(() => undefined);
    throw new Error(`There isn't enough storage space to add ${file.name}.`, { cause: error });
  }
}

export async function removeMyPhoto(photo: BackdropPhoto): Promise<void> {
  writeMyPhotos(readMyPhotos().filter((p) => p.id !== photo.id));
  const source = sourceOf(readSettings());
  const deck = readDeck(source);
  if (photo.kind === "unsplash") {
    if (source === MY_PHOTOS_SOURCE) writeDeck({ ...deck, queue: deck.queue.filter((p) => p.id !== photo.id) });
    return;
  }
  const onScreen = deck.current?.id === photo.id;
  writeDeck({ ...deck, current: onScreen ? null : deck.current, queue: deck.queue.filter((p) => p.id !== photo.id) });
  if (onScreen) showNextPhoto();
  await deleteUpload(photo.id);
}

export function useMyPhotos(): BackdropPhoto[] {
  const [photos, setPhotos] = useState(readMyPhotos);
  useEffect(() => {
    const sync = () => setPhotos(readMyPhotos());
    window.addEventListener(MY_PHOTOS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(MY_PHOTOS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return photos;
}

export async function photoUrl(photo: BackdropPhoto): Promise<string | null> {
  switch (photo.kind) {
    case "unsplash":
      return loadImage(photoSrc(photo));
    case "upload":
      return uploadUrl(photo.id, "full");
  }
}

export function DownloadButton({
  photo,
  iconSize,
  className,
}: {
  photo: UnsplashPhoto;
  iconSize: number;
  className: string;
}) {
  const [{ downloadSize }] = useBackdropSettings();
  const [status, setStatus] = useState<"idle" | "busy" | "failed">("idle");
  const download = () => {
    setStatus("busy");
    downloadPhoto(photo, downloadSize).then(
      () => setStatus("idle"),
      () => {
        setStatus("failed");
        window.open(downloadSrc(photo, downloadSize), "_blank", "noopener");
      }
    );
  };
  return (
    <>
      <button
        type="button"
        title={status === "failed" ? "Couldn't download the photo, so it opened in a new tab" : "Download"}
        aria-label={`Download photo by ${photo.author}`}
        aria-busy={status === "busy"}
        disabled={status === "busy"}
        onClick={download}
        className={className}
      >
        <Icon name="download" size={iconSize} />
      </button>
      <span aria-live="polite" className="sr-only">
        {status === "failed" && "Couldn't download the photo, so it opened in a new tab."}
      </span>
    </>
  );
}

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const refilling = new Map<string, Promise<Deck>>();

function refill(settings: SourceSettings, replace = false): Promise<Deck> {
  const source = sourceOf(settings);
  const pending = refilling.get(source);
  if (pending && !replace) return pending;
  const mine = source === MY_PHOTOS_SOURCE;
  const active = () => sourceOf(readSettings()) === source;
  const fetching = mine ? Promise.resolve(shuffled(readMyPhotos())) : fetchPhotos(settings.topic, settings.query);
  const filled = fetching
    .then(
      (photos) => {
        const deck = readDeck(source);
        const kept = replace ? [] : deck.queue;
        const queue = mine ? kept.filter((p) => photos.some((f) => f.id === p.id)) : kept;
        const seen = new Set([deck.current?.id, ...queue.map((p) => p.id)]);
        const next = { ...deck, queue: [...queue, ...photos.filter((p) => !seen.has(p.id))], failure: null };
        if (active()) writeDeck(next);
        return next;
      },
      (error: unknown) => {
        const deck = readDeck(source);
        const failure = {
          message: error instanceof Error ? error.message : String(error),
          at: Date.now(),
          attempts: (deck.failure?.attempts ?? 0) + 1,
        };
        if (active()) writeDeck({ ...deck, failure });
        throw error;
      }
    )
    .finally(() => {
      if (refilling.get(source) === filled) refilling.delete(source);
    });
  refilling.set(source, filled);
  return filled;
}

const retryAt = (failure: Failure) => failure.at + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (failure.attempts - 1));

const backingOff = (deck: Deck) => deck.failure !== null && Date.now() < retryAt(deck.failure);

function advance(deck: Deck): Deck | null {
  const [next, ...queue] = deck.queue;
  if (!next) return null;
  if (next.kind === "unsplash") trackDownload(next);
  const advanced = { ...deck, current: next, queue, shownAt: Date.now() };
  writeDeck(advanced);
  return advanced;
}

const isDue = (deck: Deck, frequency: Frequency) =>
  !deck.current || Date.now() - deck.shownAt >= FREQUENCY_MS[frequency];

function decode(src: string): Promise<boolean> {
  const img = new Image();
  img.src = src;
  return img.decode().then(
    () => true,
    () => false
  );
}

type Layer = { photo: BackdropPhoto; src: string; fadeMs: number };

type ShowResult = "shown" | "failed" | "missing" | "stale";

function useParallax(enabled: boolean) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  useEffect(() => {
    const stage = stageRef.current;
    if (!enabled || !stage || reduced) return;
    let frame = 0;
    const move = (x: number, y: number) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        stage.style.setProperty("--px", `${x * -PARALLAX_PX}px`);
        stage.style.setProperty("--py", `${y * -PARALLAX_PX}px`);
      });
    };
    const onMove = (e: PointerEvent) => move(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5);
    const onLeave = () => move(0, 0);
    window.addEventListener("pointermove", onMove);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      stage.style.removeProperty("--px");
      stage.style.removeProperty("--py");
    };
  }, [enabled, reduced]);
  return stageRef;
}

export function UnsplashCredit({ photo }: { photo: UnsplashPhoto }) {
  return (
    <>
      Photo by{" "}
      <a href={photo.authorUrl} target="_blank" rel="noopener noreferrer" className="focus-ring">
        {photo.author}
      </a>{" "}
      on{" "}
      <a href={UNSPLASH_HOME} target="_blank" rel="noopener noreferrer" className="focus-ring">
        Unsplash
      </a>
      {photo.location && <span className="backdrop-location"> · {photo.location}</span>}
    </>
  );
}

export default function Backdrop() {
  const [settings] = useBackdropSettings();
  const myPhotos = useMyPhotos();
  const enabled = UNSPLASH_ENABLED || myPhotos.length > 0;
  const [placeholder] = useState(() => readDeck(sourceOf(readSettings())).current?.color);
  const [layers, setLayers] = useState<Layer[]>([]);
  const layersRef = useRef<Layer[]>([]);
  const requestRef = useRef(0);
  const stageRef = useParallax(settings.motion === "parallax");
  const current = layers.at(-1)?.photo;
  const source = sourceOf(settings);
  const { topic, query, frequency, myPhotosOnly } = settings;

  useEffect(() => {
    const idle = requestIdleCallback(() => {
      pruneUploads((id) => readMyPhotos().some((photo) => photo.id === id)).catch((error: unknown) =>
        console.error("Couldn't remove unused photos:", error)
      );
    });
    return () => cancelIdleCallback(idle);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const live = { topic, query, myPhotosOnly };
    const stale = () => cancelled || sourceOf(readSettings()) !== source;

    const show = async (photo: BackdropPhoto): Promise<ShowResult> => {
      const request = ++requestRef.current;
      const latest = () => !cancelled && request === requestRef.current;
      if (layersRef.current.at(-1)?.photo.id === photo.id) return "shown";
      let src: string | null;
      try {
        src = await photoUrl(photo);
      } catch {
        return latest() ? "failed" : "stale";
      }
      if (src === null && photo.kind === "upload") {
        const removed = await removeMyPhoto(photo).then(
          () => true,
          () => false
        );
        if (!latest()) return "stale";
        return removed ? "missing" : "failed";
      }
      if (!latest()) {
        if (src) URL.revokeObjectURL(src);
        return "stale";
      }
      if (!src) return "failed";
      const decoded = await decode(src);
      if (!latest() || !decoded) {
        URL.revokeObjectURL(src);
        return latest() ? "failed" : "stale";
      }
      const previous = layersRef.current;
      previous.slice(0, -1).forEach((layer) => URL.revokeObjectURL(layer.src));
      const next = [...previous.slice(-1), { photo, src, fadeMs: previous.length ? 1600 : 500 }];
      layersRef.current = next;
      setLayers(next);
      return "shown";
    };

    const showOrSkip = async (deck: Deck): Promise<Deck> => {
      let next = deck;
      for (let skips = deck.queue.length; next.current; skips--) {
        if ((await show(next.current)) !== "failed" || skips === 0 || stale()) return next;
        next = advance(next) ?? next;
      }
      return next;
    };

    const step = async (force: boolean) => {
      let deck = readDeck(source);
      let canRefill = force || !backingOff(deck);
      const fill = async (): Promise<Deck> => {
        if (!canRefill) return deck;
        try {
          return await refill(live);
        } catch {
          canRefill = false;
          return readDeck(source);
        }
      };
      if (force || isDue(deck, frequency)) {
        if (!deck.queue.length) deck = await fill();
        if (stale()) return;
        deck = advance(deck) ?? deck;
      }
      deck = await showOrSkip(deck);
      if (stale()) return;
      if (deck.queue.length < REFILL_BELOW) deck = await fill();
      if (stale()) return;
      const ahead = deck.queue.slice(0, CACHED_AHEAD).filter((photo) => photo.kind === "unsplash");
      await Promise.all(ahead.map((photo) => warmImage(photoSrc(photo))));
      if (stale()) return;
      const shown = deck.current?.kind === "unsplash" ? [deck.current] : [];
      void pruneImages([...shown, ...ahead].map(photoSrc));
    };

    const onVisible = () => {
      if (!document.hidden) void step(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === DECK_KEY) onVisible();
    };
    onVisible();
    const onNext = () => void step(true);
    const onShow = (e: Event) => {
      const photo = e instanceof CustomEvent ? parsePhoto(e.detail) : null;
      if (!photo) return;
      const deck = readDeck(source);
      if (photo.kind === "unsplash") trackDownload(photo);
      writeDeck({ ...deck, current: photo, shownAt: Date.now(), queue: deck.queue.filter((p) => p.id !== photo.id) });
      void show(photo);
    };
    const onRefresh = () => {
      void refill(live, true).then(
        () => step(true),
        () => undefined
      );
    };
    const timer = setInterval(() => {
      if (!document.hidden && isDue(readDeck(source), frequency)) void step(false);
    }, 60_000);
    window.addEventListener(NEXT_EVENT, onNext);
    window.addEventListener(SHOW_EVENT, onShow);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener(NEXT_EVENT, onNext);
      window.removeEventListener(SHOW_EVENT, onShow);
      window.removeEventListener(REFRESH_EVENT, onRefresh);
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, source, topic, query, frequency, myPhotosOnly]);

  const color = enabled ? (current?.color ?? placeholder) : undefined;

  useEffect(() => {
    if (!color) return;
    document.documentElement.dataset.backdrop = "photo";
    return () => {
      delete document.documentElement.dataset.backdrop;
    };
  }, [color]);

  if (!color) return null;

  return (
    <>
      <div
        aria-hidden
        className="backdrop"
        data-motion={settings.motion}
        style={
          {
            backgroundColor: color,
            "--bd-dim": settings.dim / 100,
            "--bd-blur": `${settings.blur}px`,
          } as React.CSSProperties
        }
      >
        <div ref={stageRef} className="backdrop-stage">
          {layers.map(({ photo, src, fadeMs }) => (
            <div
              key={photo.id}
              className="backdrop-layer"
              style={{ backgroundImage: `url("${src}")`, animationDuration: `${fadeMs}ms, 80s` }}
            />
          ))}
        </div>
        <div className="backdrop-scrim" />
      </div>
      {current && (
        <div
          className="backdrop-credit corner-card material squircle"
          data-visibility={settings.credit}
          title={current.alt}
        >
          {UNSPLASH_ENABLED && current.kind === "unsplash" && settings.cardFavorite && (
            <button
              type="button"
              title={myPhotos.some((p) => p.id === current.id) ? "Remove from My photos" : "Add to My photos"}
              aria-label="Favorite this photo"
              aria-pressed={myPhotos.some((p) => p.id === current.id)}
              onClick={() => toggleFavorite(current)}
              className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true }, "favorite-btn")}
            >
              <Icon name="heart" size={13} />
            </button>
          )}
          {settings.cardNext && (
            <button
              type="button"
              title="Show another photo"
              aria-label="Show another photo"
              onClick={showNextPhoto}
              className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
            >
              <Icon name="reset" size={13} />
            </button>
          )}
          {UNSPLASH_ENABLED && current.kind === "unsplash" && settings.cardDownload && (
            <DownloadButton
              photo={current}
              iconSize={13}
              className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
            />
          )}
          {UNSPLASH_ENABLED && current.kind === "unsplash" && settings.cardOpen && (
            <a
              href={photoPage(current)}
              target="_blank"
              rel="noopener noreferrer"
              title="Open on Unsplash"
              aria-label="Open this photo on Unsplash"
              className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
            >
              <Icon name="external" size={13} />
            </a>
          )}
          <span key={current.id} className="backdrop-credit-text truncate animate-fade-in">
            {current.kind === "unsplash" ? <UnsplashCredit photo={current} /> : "Your photo"}
          </span>
        </div>
      )}
    </>
  );
}
