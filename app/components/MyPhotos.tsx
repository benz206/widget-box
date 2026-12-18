import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  addUpload,
  DownloadButton,
  removeMyPhoto,
  showPhoto,
  UnsplashCredit,
  useDeck,
  useMyPhotos,
  type BackdropPhoto,
} from "./Backdrop";
import Button, { buttonClass } from "./ui/Button";
import ConfirmDialog from "./ui/ConfirmDialog";
import Icon from "./ui/Icon";
import { photoPage, UNSPLASH_ENABLED } from "@/lib/api/unsplash";
import { UPLOAD_TYPES, uploadUrl } from "@/lib/storage/uploads";

type PhotoSize = "thumb" | "full";

const UNSPLASH_SIZES: Record<PhotoSize, Record<string, string>> = {
  thumb: { w: "320", h: "200", fit: "crop", q: "70", fm: "avif" },
  full: { w: "2000", fit: "max", q: "80", fm: "avif" },
};

const addedDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function unsplashSrc(raw: string, size: PhotoSize) {
  const url = new URL(raw);
  for (const [key, value] of Object.entries(UNSPLASH_SIZES[size])) url.searchParams.set(key, value);
  return url.toString();
}

function photoLabel(photo: BackdropPhoto) {
  switch (photo.kind) {
    case "unsplash":
      return `${photo.alt} by ${photo.author}`;
    case "upload":
      return photo.alt;
  }
}

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

const photoCount = (count: number) => `${count} photo${count === 1 ? "" : "s"}`;

type PhotoSrc = { state: "loading" } | { state: "ready"; src: string } | { state: "broken" };

function usePhotoSrc(photo: BackdropPhoto, size: PhotoSize): PhotoSrc {
  const { kind, id } = photo;
  const [loaded, setLoaded] = useState<{ key: string; src: PhotoSrc } | null>(null);
  const removeMissing = useEffectEvent(() => removeMyPhoto(photo));
  useEffect(() => {
    if (kind !== "upload") return;
    let cancelled = false;
    let url: string | null = null;
    const settle = (src: PhotoSrc) => setLoaded({ key: `${id}:${size}`, src });
    const broken = () => !cancelled && settle({ state: "broken" });
    uploadUrl(id, size).then((found) => {
      if (cancelled) {
        if (found) URL.revokeObjectURL(found);
        return;
      }
      if (found) {
        url = found;
        settle({ state: "ready", src: found });
        return;
      }
      removeMissing().catch(broken);
    }, broken);
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [kind, id, size]);
  if (photo.kind === "unsplash") return { state: "ready", src: unsplashSrc(photo.raw, size) };
  return loaded?.key === `${id}:${size}` ? loaded.src : { state: "loading" };
}

function PhotoImage({
  photo,
  size,
  alt,
  className,
}: {
  photo: BackdropPhoto;
  size: PhotoSize;
  alt: string;
  className?: string;
}) {
  const src = usePhotoSrc(photo, size);
  switch (src.state) {
    case "loading":
      return null;
    case "ready":
      return <img src={src.src} alt={alt} loading={size === "thumb" ? "lazy" : undefined} className={className} />;
    case "broken":
      return (
        <span role="img" aria-label="Couldn't load this photo" title="Couldn't load this photo" className="photo-broken">
          <Icon name="alert" size={size === "thumb" ? 16 : 24} />
        </span>
      );
  }
}

function PreviewCredit({ photo }: { photo: BackdropPhoto }) {
  switch (photo.kind) {
    case "unsplash":
      return (
        <p className="truncate">
          <UnsplashCredit photo={photo} />
        </p>
      );
    case "upload":
      return (
        <>
          <p className="truncate font-medium">{photo.alt}</p>
          <p className="text-[12px] text-secondary">Added {addedDate.format(photo.addedAt)}</p>
        </>
      );
  }
}

function PhotoPreview({
  photos,
  index,
  onScreen,
  onStep,
  onRemove,
  onClose,
}: {
  photos: BackdropPhoto[];
  index: number;
  onScreen: string | undefined;
  onStep: (delta: number) => void;
  onRemove: (photo: BackdropPhoto) => void;
  onClose: () => void;
}) {
  const photo = photos[index];
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [stepped, setStepped] = useState(false);
  const label = photoLabel(photo);
  const iconButton = buttonClass({ variant: "secondary", iconOnly: true });

  useEffect(() => {
    ref.current?.showModal();
    closeRef.current?.focus();
  }, []);

  const step = (delta: number) => {
    setStepped(true);
    onStep(delta);
  };

  return createPortal(
    <dialog
      ref={ref}
      closedby="any"
      aria-label={`Preview of ${label}`}
      className="photo-preview animate-sheet-in"
      onCancel={(e) => e.stopPropagation()}
      onClose={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (confirming || photos.length < 2) return;
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="photo-preview-stage" style={{ backgroundColor: photo.color }}>
        <PhotoImage key={photo.id} photo={photo} size="full" alt={label} className="animate-fade-in" />
        {photos.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              title="Previous photo"
              onClick={() => step(-1)}
              className="photo-preview-step focus-ring"
              data-side="previous"
            >
              <Icon name="chevronLeft" size={18} />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              title="Next photo"
              onClick={() => step(1)}
              className="photo-preview-step focus-ring"
              data-side="next"
            >
              <Icon name="chevronRight" size={18} />
            </button>
          </>
        )}
      </div>
      <div className="photo-preview-bar">
        <div className="photo-preview-credit min-w-0 flex-1">
          <PreviewCredit photo={photo} />
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {photo.kind === "unsplash" && (
            <>
              <DownloadButton photo={photo} iconSize={14} className={iconButton} />
              <a
                href={photoPage(photo)}
                target="_blank"
                rel="noopener noreferrer"
                title="Open on Unsplash"
                aria-label="Open this photo on Unsplash"
                className={iconButton}
              >
                <Icon name="external" size={14} />
              </a>
            </>
          )}
          <Button onClick={photo.kind === "upload" ? () => setConfirming(true) : () => onRemove(photo)}>
            <Icon name="trash" size={14} />
            Remove from My photos
          </Button>
          <Button variant="primary" disabled={photo.id === onScreen} onClick={() => showPhoto(photo)}>
            <Icon name="photo" size={14} />
            {photo.id === onScreen ? "On screen" : "Show now"}
          </Button>
          <Button ref={closeRef} variant="ghost" iconOnly aria-label="Close" onClick={() => ref.current?.close()}>
            <Icon name="xmark" size={14} />
          </Button>
        </div>
      </div>
      <p role="status" className="sr-only">
        {stepped && `Photo ${index + 1} of ${photos.length}, ${label}`}
      </p>
      {confirming && (
        <ConfirmDialog
          title="Delete this photo?"
          description={`“${photo.alt}” will be removed from My photos and deleted from this browser.`}
          confirmLabel="Delete"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            flushSync(() => setConfirming(false));
            onRemove(photo);
            closeRef.current?.focus();
          }}
        />
      )}
    </dialog>,
    document.body
  );
}

export default function MyPhotos({ selected }: { selected: boolean }) {
  const photos = useMyPhotos();
  const onScreen = useDeck().current?.id;
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [adding, setAdding] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const adds = useRef(Promise.resolve());
  const previewIndex = photos.findIndex((photo) => photo.id === previewId);

  useEffect(() => {
    const block = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", block);
    window.addEventListener("drop", block);
    return () => {
      window.removeEventListener("dragover", block);
      window.removeEventListener("drop", block);
    };
  }, []);

  const addFiles = async (files: File[]) => {
    setAdding(true);
    setStatus(`Adding ${photoCount(files.length)}…`);
    const failed: string[] = [];
    for (const file of files) {
      await addUpload(file).catch((error: unknown) => failed.push(errorMessage(error, `${file.name} couldn't be added.`)));
    }
    const added = `Added ${photoCount(files.length - failed.length)}.`;
    setStatus(failed.length ? `${added} ${failed.length} couldn't be added.` : added);
    setErrors((previous) => [...previous, ...failed]);
    setAdding(false);
  };

  const add = (files: File[]) => {
    if (!files.length) return;
    setErrors([]);
    adds.current = adds.current.then(() => addFiles(files));
  };

  const remove = (photo: BackdropPhoto) => {
    const neighbor = photos[previewIndex + 1] ?? photos[previewIndex - 1];
    flushSync(() => setPreviewId(neighbor?.id ?? null));
    if (!neighbor) addRef.current?.focus();
    removeMyPhoto(photo).catch((error: unknown) =>
      setErrors([errorMessage(error, `${photo.alt} couldn't be removed.`)])
    );
  };

  return (
    <section>
      <div className="my-photos-header">
        <h4 className="drawer-section-title">
          My photos
          {photos.length > 0 && <span className="tabular font-normal text-secondary"> {photos.length}</span>}
        </h4>
        <Button ref={addRef} size="sm" aria-disabled={adding} onClick={() => !adding && inputRef.current?.click()}>
          <Icon name="plus" size={13} />
          {adding ? "Adding…" : "Add photos"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept={UPLOAD_TYPES.join(",")}
          multiple
          hidden
          onChange={(e) => {
            add(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      <div
        className="my-photos-drop"
        data-dragging={dragging || undefined}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          add(Array.from(e.dataTransfer.files));
        }}
      >
        {photos.length === 0 ? (
          <p className="text-[13px] text-secondary text-pretty">
            {selected ? "Nothing to show yet. " : ""}
            {UNSPLASH_ENABLED
              ? "Press the heart by the photo credit to save the photo on screen, or add your own from this computer. You can also drop them here."
              : "Add photos from this computer, or drop them here, and the background rotates through them."}
          </p>
        ) : (
          <>
            <p className="mb-3 text-[13px] text-secondary text-pretty">
              Pick one to see it larger. Drop images here to add them.
            </p>
            <ul className="my-photos-grid">
              {photos.map((photo) => (
                <li key={photo.id} className="my-photo-thumb" style={{ backgroundColor: photo.color }}>
                  <button
                    type="button"
                    title={photoLabel(photo)}
                    aria-label={`Preview ${photoLabel(photo)}`}
                    aria-current={photo.id === onScreen || undefined}
                    onClick={() => setPreviewId(photo.id)}
                    className="my-photo-show focus-ring"
                  >
                    <PhotoImage photo={photo} size="thumb" alt="" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
      {errors.length > 0 && (
        <div role="alert" className="callout mt-3" data-tone="negative">
          <Icon name="alert" size={14} />
          <ul>
            {errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      {previewIndex !== -1 && (
        <PhotoPreview
          photos={photos}
          index={previewIndex}
          onScreen={onScreen}
          onStep={(delta) => setPreviewId(photos[(previewIndex + delta + photos.length) % photos.length].id)}
          onRemove={remove}
          onClose={() => {
            setPreviewId(null);
            if (document.activeElement === document.body) addRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}
