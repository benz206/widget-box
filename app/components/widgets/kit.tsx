import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import Icon, { type IconName } from "@/app/components/ui/Icon";
import { peek, write } from "@/lib/api/cache";
import type { WeatherKind } from "@/lib/weather-codes";

// ── Hooks ──────────────────────────────────────────────────────────────────

/** A ticking clock. */
export function useNow(intervalMs: number | null = 1000): Date | null {
  const [now, setNow] = useState<Date | null>(() => new Date());
  useLayoutEffect(() => {
    if (intervalMs === null) return;
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(id);
      if (document.hidden) return;
      setNow(new Date());
      id = setTimeout(tick, intervalMs - (Date.now() % intervalMs));
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs]);
  return now;
}

type Remote<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  updatedAt: number | null;
};

function snapshot<T>(key: string | null, persist: boolean): Pick<Remote<T>, "data" | "updatedAt"> {
  const entry = key && persist ? peek<T>(`remote:${key}`) : null;
  return { data: entry?.value ?? null, updatedAt: entry?.at ?? null };
}

/** Fetches JSON, refreshes on an interval, and pauses while the tab is hidden. */
export function useRemote<T>(
  key: string | null,
  fetcher: (signal: AbortSignal) => Promise<T>,
  refreshMs?: number,
  persist = true
): Remote<T> {
  const [state, setState] = useState<Remote<T>>(() => ({
    ...snapshot<T>(key, persist),
    error: null,
    loading: Boolean(key),
  }));
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    if (!key) {
      setState({ data: null, error: null, loading: false, updatedAt: null });
      return;
    }

    let controller: AbortController | null = null;
    let cancelled = false;

    const load = async () => {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      try {
        const data = await fetcherRef.current(controller.signal);
        if (cancelled) return;
        if (persist) write(`remote:${key}`, data);
        setState({ data, error: null, loading: false, updatedAt: Date.now() });
      } catch (error) {
        if (cancelled || (error as Error).name === "AbortError") return;
        setState((prev) => ({
          ...prev,
          error: (error as Error).message,
          loading: false,
        }));
      }
    };

    // A new url means different data — keeping the old response on screen
    // would show the previous city's weather under the new city's name.
    setState({ ...snapshot<T>(key, persist), error: null, loading: true });
    load();

    const id = refreshMs ? setInterval(load, refreshMs) : null;
    const onVisible = () => !document.hidden && load();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);

    return () => {
      cancelled = true;
      controller?.abort();
      if (id) clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
    };
  }, [key, refreshMs, persist]);

  return state;
}

// ── Layout ─────────────────────────────────────────────────────────────────

export function WidgetHeader({
  icon,
  label,
  accent,
}: {
  icon: IconName;
  label: string;
  accent?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span style={{ color: accent }} className="shrink-0">
        <Icon name={icon} size={13} strokeWidth={2} />
      </span>
      <span className="truncate text-[11px] font-semibold text-secondary">
        {label}
      </span>
    </div>
  );
}

export function WidgetMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full w-full items-center justify-center px-2 text-center">
      <p className="text-[11px] leading-snug text-tertiary">{children}</p>
    </div>
  );
}

type BoundaryProps = { resetKeys: unknown[]; children: React.ReactNode };
type BoundaryState = { failed: boolean; resetKeys: unknown[] };

export class WidgetBoundary extends React.Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false, resetKeys: this.props.resetKeys };

  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState
  ): Partial<BoundaryState> | null {
    const changed = props.resetKeys.some((key, i) => !Object.is(key, state.resetKeys[i]));
    return changed ? { failed: false, resetKeys: props.resetKeys } : null;
  }

  render() {
    if (this.state.failed) return <WidgetMessage>This widget hit an error.</WidgetMessage>;
    return this.props.children;
  }
}

function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function StaleNote({
  error,
  updatedAt,
}: {
  error: string | null;
  updatedAt: number | null;
}) {
  const now = useNow(60_000);
  if (!error || updatedAt === null || !now) return null;
  return (
    <div className="truncate text-[10px] text-tertiary" title={error}>
      Updated {ago(now.getTime() - updatedAt)}
    </div>
  );
}

export function WidgetSkeleton() {
  return (
    <div className="flex h-full w-full animate-pulse flex-col justify-between">
      <div className="h-2.5 w-16 rounded-full bg-fill" />
      <div className="h-7 w-24 rounded-lg bg-fill" />
      <div className="h-2.5 w-20 rounded-full bg-fill" />
    </div>
  );
}

/** A compact, non-jarring control for in-widget actions. */
export function TapButton({
  onClick,
  label,
  icon,
  filled,
  accent,
}: {
  onClick: () => void;
  label: string;
  icon: IconName;
  filled?: boolean;
  accent?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="press focus-ring flex h-8 w-8 items-center justify-center rounded-full"
      style={
        filled
          ? { background: accent, color: "#fff" }
          : { background: "var(--fill)", color: "var(--label)" }
      }
    >
      <Icon name={icon} size={15} strokeWidth={2} />
    </button>
  );
}

// ── Marks ──────────────────────────────────────────────────────────────────

export function ProgressRing({
  progress,
  color,
  radius,
  stroke,
}: {
  progress: number;
  color: string;
  radius: number;
  stroke: number;
}) {
  const circumference = 2 * Math.PI * radius;
  const filled = Math.min(1, Math.max(0, progress)) * circumference;
  return (
    <>
      <circle
        r={radius}
        fill="none"
        stroke={color}
        strokeOpacity={0.2}
        strokeWidth={stroke}
      />
      <circle
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
        transform="rotate(-90)"
        style={{ transition: "stroke-dasharray 500ms var(--ease-out-ios)" }}
      />
    </>
  );
}

export function Sparkline({
  values,
  color,
  width,
  height,
}: {
  values: number[];
  color: string;
  width: number;
  height: number;
}) {
  if (values.length < 2) return <div style={{ width, height }} />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 1.5;
  const points = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - pad - ((v - min) / range) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const SUN = "#ffcc00";
const CLOUD = "#c7c7cc";
const CLOUD_DARK = "#8e8e93";
const RAIN = "#0a84ff";
const SNOW = "#e5f2ff";
const BOLT = "#ffd60a";
const MOON = "#dfe3ea";

/** Weather marks, in the spirit of multicolour SF Symbols. */
export function WeatherGlyph({
  kind,
  isDay = true,
  size = 40,
}: {
  kind: WeatherKind;
  isDay?: boolean;
  size?: number;
}) {
  const props = { width: size, height: size, viewBox: "0 0 48 48", "aria-hidden": true } as const;
  const cloud = (
    <path
      d="M15 36a7.5 7.5 0 0 1-.8-15 10.5 10.5 0 0 1 20.1 2.4A6.6 6.6 0 0 1 33 36Z"
      fill={CLOUD}
    />
  );

  switch (kind) {
    case "clear":
      return isDay ? (
        <svg {...props}>
          <circle cx="24" cy="24" r="9" fill={SUN} />
          {Array.from({ length: 8 }).map((_, i) => {
            const a = (i * Math.PI) / 4;
            return (
              <line
                key={i}
                x1={24 + Math.cos(a) * 13}
                y1={24 + Math.sin(a) * 13}
                x2={24 + Math.cos(a) * 19}
                y2={24 + Math.sin(a) * 19}
                stroke={SUN}
                strokeWidth="3"
                strokeLinecap="round"
              />
            );
          })}
        </svg>
      ) : (
        <svg {...props}>
          <path
            d="M35 28.5A13 13 0 0 1 19.5 13a13.5 13.5 0 1 0 15.5 15.5Z"
            fill={MOON}
          />
        </svg>
      );
    case "partly":
      return (
        <svg {...props}>
          {isDay ? (
            <circle cx="32" cy="17" r="7.5" fill={SUN} />
          ) : (
            <path d="M38 21a9 9 0 0 1-10.7-10.7A9.4 9.4 0 1 0 38 21Z" fill={MOON} />
          )}
          <path
            d="M14 37a7 7 0 0 1-.7-14 10 10 0 0 1 19.1 2.3A6.2 6.2 0 0 1 31.5 37Z"
            fill={CLOUD}
          />
        </svg>
      );
    case "cloudy":
      return (
        <svg {...props}>
          <path
            d="M30 18a8.5 8.5 0 0 1 8 8 5.6 5.6 0 0 1-1 11H20a8 8 0 0 1-.8-16A9.5 9.5 0 0 1 30 18Z"
            fill={CLOUD_DARK}
            opacity="0.55"
          />
          {cloud}
        </svg>
      );
    case "fog":
      return (
        <svg {...props}>
          {cloud}
          <g stroke={CLOUD_DARK} strokeWidth="3" strokeLinecap="round">
            <line x1="12" y1="40" x2="36" y2="40" />
            <line x1="16" y1="45" x2="32" y2="45" />
          </g>
        </svg>
      );
    case "drizzle":
    case "rain":
      return (
        <svg {...props}>
          {cloud}
          <g stroke={RAIN} strokeWidth="3" strokeLinecap="round">
            <line x1="18" y1="39" x2="16" y2="45" />
            <line x1="25" y1="39" x2="23" y2="46" />
            <line x1="32" y1="39" x2="30" y2="45" />
          </g>
        </svg>
      );
    case "snow":
      return (
        <svg {...props}>
          {cloud}
          <g fill={SNOW}>
            <circle cx="17" cy="42" r="2.2" />
            <circle cx="24" cy="45" r="2.2" />
            <circle cx="31" cy="42" r="2.2" />
          </g>
        </svg>
      );
    case "storm":
      return (
        <svg {...props}>
          {cloud}
          <path d="M25 36 19 46h5l-2 7 9-11h-5l3-6Z" fill={BOLT} />
        </svg>
      );
  }
}

/** Moon disc lit from the correct limb for the given phase (0..1). */
export function MoonGlyph({
  phase,
  size = 40,
}: {
  phase: number;
  size?: number;
}) {
  const r = size / 2 - 1;
  const c = size / 2;
  const id = useId();
  // The terminator is an ellipse whose width collapses to zero at the
  // quarters and flips sense across them. Waxing lights the right limb.
  const k = Math.cos(phase * Math.PI * 2);
  const waxing = phase < 0.5;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <defs>
        <mask id={id}>
          <rect width={size} height={size} fill="black" />
          <circle cx={c} cy={c} r={r} fill="white" />
          <rect x={waxing ? 0 : c} y={0} width={c} height={size} fill="black" />
          <ellipse
            cx={c}
            cy={c}
            rx={Math.abs(k) * r}
            ry={r}
            fill={k > 0 ? "black" : "white"}
          />
        </mask>
      </defs>
      <circle cx={c} cy={c} r={r} fill="var(--fill-secondary)" />
      <circle cx={c} cy={c} r={r} fill={MOON} mask={`url(#${id})`} />
    </svg>
  );
}

// ── Formatting ─────────────────────────────────────────────────────────────

export function toDisplayTemp(celsius: number, units: "c" | "f"): number {
  return Math.round(units === "f" ? celsius * 1.8 + 32 : celsius);
}

export function formatPrice(value: number): string {
  const digits = value >= 1000 ? 0 : value >= 1 ? 2 : 4;
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function dayKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}
