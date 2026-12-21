import {
  fetchSubway,
  GRACE_MS,
  subwayKey,
  unknownLines,
  type Arrival,
  type SubwayResponse,
  type Direction,
  type DirectionChoice,
} from "@/lib/api/mta";
import { findSubwayStation, SUBWAY_OPTIONS, SUBWAY_ROUTES, type SubwayStation } from "@/lib/mta/stations";
import {
  StaleNote,
  useNow,
  useRemote,
  WidgetHeader,
  WidgetMessage,
  WidgetSkeleton,
} from "@/app/components/widgets/kit";
import type { ConfigOption, WidgetDefinition, WidgetSize, WidgetViewProps } from "../types";
import { formatEta, minutesUntil, REFRESH_MS, TICK_MS } from "./transit";

const ACCENT = "#0a84ff";
const TERMINAL = "Last Stop";
const NONE = "No upcoming trains";

function isDirectionChoice(value: unknown): value is DirectionChoice {
  return value === "N" || value === "S" || value === "both";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function directionLabel(station: SubwayStation, direction: Direction): string {
  return direction === "N" ? station.north : station.south;
}

function shownDirections(station: SubwayStation, choice: DirectionChoice): Direction[] {
  if (choice !== "both") return [choice];
  const both: Direction[] = ["N", "S"];
  return both.filter((direction) => directionLabel(station, direction) !== TERMINAL);
}

function directionOptions(config: Record<string, unknown>): ConfigOption[] {
  const both = { value: "both", label: "Both directions" };
  const station = findSubwayStation(String(config.station ?? ""));
  if (!station) return [both];
  return [both, { value: "N", label: station.north }, { value: "S", label: station.south }];
}

function Bullet({ routeId, small }: { routeId: string; small?: boolean }) {
  const route = SUBWAY_ROUTES[routeId];
  const box = small ? "h-[14px] min-w-[14px] text-[8.5px]" : "h-[18px] min-w-[18px] text-[10px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full px-[3px] font-bold leading-none ${box}`}
      style={{
        background: route?.color ?? "var(--fill-secondary)",
        color: route?.textColor ?? "var(--label)",
      }}
    >
      {route?.label ?? routeId}
    </span>
  );
}

function CompactRow({ label, arrivals, now }: { label: string; arrivals: Arrival[]; now: number }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-[10px] font-semibold text-secondary">{label}</div>
      {arrivals.length === 0 ? (
        <div className="truncate text-[11px] text-tertiary">No trains soon</div>
      ) : (
        <div className="flex items-center gap-1.5">
          {arrivals.map((a) => (
            <span key={`${a.tripId}:${a.time}`} className="flex items-center gap-0.5">
              <Bullet routeId={a.routeId} small />
              <span className="tabular text-[13px] font-medium">{minutesUntil(a.time, now)}</span>
            </span>
          ))}
          <span className="text-[10px] text-tertiary">min</span>
        </div>
      )}
    </div>
  );
}

function ArrivalList({
  label,
  arrivals,
  now,
}: {
  label: string;
  arrivals: Arrival[];
  now: number;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="truncate text-[11px] font-semibold text-secondary">{label}</div>
      {arrivals.length === 0 && <div className="text-[11px] text-tertiary">No trains soon</div>}
      {arrivals.map((a) => (
        <div key={`${a.tripId}:${a.time}`} className="flex items-center gap-1.5">
          <Bullet routeId={a.routeId} />
          <span className="min-w-0 flex-1 truncate text-[12px]">{a.headsign}</span>
          <span className="tabular shrink-0 text-[12px] font-medium">{formatEta(a.time, now)}</span>
        </div>
      ))}
    </div>
  );
}

function MissingNote({ missing }: { missing: string[] }) {
  if (missing.length === 0) return null;
  return <div className="truncate text-[10px] text-tertiary">No data for {missing.join(", ")}</div>;
}

const LIMITS: Record<WidgetSize, { one: number; each: number }> = {
  small: { one: 3, each: 3 },
  medium: { one: 3, each: 3 },
  large: { one: 8, each: 4 },
};

function Arrivals({
  size,
  station,
  choice,
  lines,
}: {
  size: WidgetSize;
  station: SubwayStation;
  choice: DirectionChoice;
  lines: string[];
}) {
  const trip = { stationId: station.id, direction: choice, lines };
  const { data, error, loading, updatedAt } = useRemote<SubwayResponse>(
    subwayKey(trip),
    () => fetchSubway(trip),
    REFRESH_MS
  );
  const now = useNow(TICK_MS);

  if (!now) return <WidgetSkeleton />;

  if (!data) {
    if (loading) return <WidgetSkeleton />;
    return (
      <div className="flex h-full w-full flex-col">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <WidgetMessage>{error ?? "Transit data unavailable"}</WidgetMessage>
      </div>
    );
  }

  const nowMs = now.getTime();
  const upcoming = data.arrivals.filter((a) => a.time >= nowMs - GRACE_MS);
  const directions = shownDirections(station, choice);
  const limit = directions.length > 1 ? LIMITS[size].each : LIMITS[size].one;
  const sections = directions.map((direction) => ({
    direction,
    label: directionLabel(station, direction),
    arrivals: upcoming.filter((a) => a.direction === direction).slice(0, limit),
  }));

  if (sections.every((section) => section.arrivals.length === 0)) {
    if (loading) return <WidgetSkeleton />;
    return (
      <div className="flex h-full w-full flex-col">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <WidgetMessage>{error ?? NONE}</WidgetMessage>
        <MissingNote missing={data.missing} />
        <StaleNote error={error} updatedAt={updatedAt} />
      </div>
    );
  }

  if (size === "small" && sections.length === 1) {
    const [section] = sections;
    return (
      <div className="flex h-full w-full flex-col gap-1.5">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <div className="truncate text-[11px] font-semibold text-secondary">{section.label}</div>
        <div className="flex min-h-0 flex-1 flex-col justify-around">
          {section.arrivals.map((a) => (
            <div key={`${a.tripId}:${a.time}`} className="flex items-center gap-2">
              <Bullet routeId={a.routeId} />
              <span className="tabular text-[15px] font-medium">{formatEta(a.time, nowMs)}</span>
            </div>
          ))}
        </div>
        <MissingNote missing={data.missing} />
        <StaleNote error={error} updatedAt={updatedAt} />
      </div>
    );
  }

  if (size === "small") {
    return (
      <div className="flex h-full w-full flex-col gap-2">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <div className="flex min-h-0 flex-1 flex-col justify-around">
          {sections.map((section) => (
            <CompactRow key={section.direction} label={section.label} arrivals={section.arrivals} now={nowMs} />
          ))}
        </div>
        <MissingNote missing={data.missing} />
        <StaleNote error={error} updatedAt={updatedAt} />
      </div>
    );
  }

  const layout = size === "medium" ? "flex-row gap-3" : "flex-col gap-3";
  return (
    <div className="flex h-full w-full flex-col gap-2">
      <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
      <div className={`flex min-h-0 flex-1 ${layout}`}>
        {sections.map((section, i) => (
          <div
            key={section.direction}
            className={`flex min-w-0 flex-1 ${i > 0 && size === "medium" ? "border-l border-separator pl-3" : ""}`}
          >
            <ArrivalList label={section.label} arrivals={section.arrivals} now={nowMs} />
          </div>
        ))}
      </div>
      <MissingNote missing={data.missing} />
      <StaleNote error={error} updatedAt={updatedAt} />
    </div>
  );
}

function SubwayView({ size, config }: WidgetViewProps) {
  const station = findSubwayStation(String(config.station ?? ""));
  const choice = config.direction;
  const lines = config.lines;

  if (!station) {
    return (
      <div className="flex h-full w-full flex-col">
        <WidgetHeader icon="train" label="Subway" accent={ACCENT} />
        <WidgetMessage>Pick a station in settings.</WidgetMessage>
      </div>
    );
  }

  if (!isDirectionChoice(choice)) {
    return (
      <div className="flex h-full w-full flex-col">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <WidgetMessage>Pick a direction in settings.</WidgetMessage>
      </div>
    );
  }

  if (!isStringArray(lines)) {
    return (
      <div className="flex h-full w-full flex-col">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <WidgetMessage>Re-enter lines in settings.</WidgetMessage>
      </div>
    );
  }

  const wanted = lines.map((line) => line.toUpperCase());
  const unknown = unknownLines(wanted);
  if (unknown.length) {
    return (
      <div className="flex h-full w-full flex-col">
        <WidgetHeader icon="train" label={station.name} accent={ACCENT} />
        <WidgetMessage>Unknown line {unknown.join(", ")}</WidgetMessage>
      </div>
    );
  }

  return <Arrivals size={size} station={station} choice={choice} lines={wanted} />;
}

export const subwayWidget: WidgetDefinition = {
  meta: {
    id: "system.subway",
    name: "Subway",
    tagline: "Next trains at your station.",
    description:
      "Live arrivals from the MTA for one New York City subway station, in one direction or both, optionally for only the lines you ride.",
    category: "information",
    icon: "train",
    accent: ACCENT,
    tags: ["transit", "subway", "nyc", "mta"],
    sizes: ["small", "medium", "large"],
    defaultSize: "medium",
  },
  defaultConfig: { station: "127", direction: "both", lines: [] },
  configFields: [
    {
      kind: "search",
      key: "station",
      label: "Station",
      options: SUBWAY_OPTIONS,
      placeholder: "Search stations",
      help: "Type a name, then pick from the list",
    },
    { kind: "select", key: "direction", label: "Direction", options: directionOptions },
    {
      kind: "list",
      key: "lines",
      label: "Lines",
      placeholder: "All lines",
      help: "Only these lines, comma separated, like A, C",
    },
  ],
  View: SubwayView,
};
