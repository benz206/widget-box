import { fetchRail, GRACE_MS, railKey, type Departure } from "@/lib/api/mta";
import { findRailStation, RAILROADS, railOptions, type Railroad, type RailStation } from "@/lib/mta/stations";
import {
  StaleNote,
  useNow,
  useRemote,
  WidgetHeader,
  WidgetMessage,
  WidgetSkeleton,
} from "@/app/components/widgets/kit";
import type { WidgetDefinition, WidgetSize, WidgetViewProps } from "../types";
import { formatEta, formatTime, REFRESH_MS, TICK_MS } from "./transit";

const ROWS: Record<WidgetSize, number> = { small: 1, medium: 3, large: 6 };

type Line = { railroad: Railroad; name: string; accent: string };

function rideMinutes(departure: Departure): number {
  return Math.round((departure.arrival - departure.departure) / 60_000);
}

function Departures({
  line,
  size,
  from,
  to,
}: {
  line: Line;
  size: WidgetSize;
  from: RailStation;
  to: RailStation;
}) {
  const trip = { railroad: line.railroad, fromId: from.id, toId: to.id };
  const { data, error, loading, updatedAt } = useRemote<Departure[]>(
    railKey(trip),
    (signal) => fetchRail(trip, signal),
    REFRESH_MS
  );
  const now = useNow(TICK_MS);
  const header = <WidgetHeader icon="train" label={`${from.name} → ${to.name}`} accent={line.accent} />;

  if (!now) return <WidgetSkeleton />;

  if (!data) {
    if (loading) return <WidgetSkeleton />;
    return (
      <div className="flex h-full w-full flex-col">
        {header}
        <WidgetMessage>{error ?? "Transit data unavailable"}</WidgetMessage>
      </div>
    );
  }

  const nowMs = now.getTime();
  const rows = data.filter((d) => d.departure >= nowMs - GRACE_MS).slice(0, ROWS[size]);

  if (rows.length === 0) {
    if (loading) return <WidgetSkeleton />;
    return (
      <div className="flex h-full w-full flex-col">
        {header}
        <WidgetMessage>No departures to {to.name} soon</WidgetMessage>
        <StaleNote error={error} updatedAt={updatedAt} />
      </div>
    );
  }

  if (size === "small") {
    const [next] = rows;
    return (
      <div className="flex h-full w-full flex-col justify-between">
        {header}
        <div>
          <div className="tabular text-[1.6rem] font-light leading-none tracking-tight">
            {formatTime(next.departure)}
          </div>
          <div className="tabular mt-1 text-[12px] font-semibold">
            {formatEta(next.departure, nowMs)}
          </div>
          <div className="tabular truncate text-[11px] text-tertiary">
            {next.track ? `Track ${next.track} · ` : ""}
            Arrives {formatTime(next.arrival)}
          </div>
          <StaleNote error={error} updatedAt={updatedAt} />
        </div>
      </div>
    );
  }

  const routes = RAILROADS[line.railroad].routes;
  return (
    <div className="flex h-full w-full flex-col gap-2">
      {header}
      <div className="flex min-h-0 flex-1 flex-col justify-around">
        {rows.map((d) => {
          const route = routes[d.routeId];
          return (
            <div key={`${d.tripId}:${d.departure}`} className="flex items-center gap-2">
              {size === "large" && (
                <span
                  className="h-7 w-[3px] shrink-0 rounded-full"
                  style={{ background: route?.color ?? "var(--fill-tertiary)" }}
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="tabular truncate text-[12px] font-semibold leading-tight">
                  {formatTime(d.departure)} → {formatTime(d.arrival)}
                </div>
                {size === "large" && (
                  <div className="tabular truncate text-[10px] text-tertiary">
                    {route ? `${route.name} · ` : ""}
                    {formatEta(d.departure, nowMs)}
                  </div>
                )}
              </div>
              <span className="tabular shrink-0 text-[11px] text-tertiary">{rideMinutes(d)} min</span>
              <span className="tabular w-[52px] shrink-0 truncate text-right text-[11px] text-secondary">
                {d.track ? `Track ${d.track}` : ""}
              </span>
            </div>
          );
        })}
      </div>
      <StaleNote error={error} updatedAt={updatedAt} />
    </div>
  );
}

function railWidget({
  line,
  id,
  tagline,
  description,
  tags,
  from,
  to,
}: {
  line: Line;
  id: string;
  tagline: string;
  description: string;
  tags: string[];
  from: string;
  to: string;
}): WidgetDefinition {
  function RailView({ size, config }: WidgetViewProps) {
    const origin = findRailStation(line.railroad, String(config.from ?? ""));
    const destination = findRailStation(line.railroad, String(config.to ?? ""));
    if (!origin || !destination) {
      return (
        <div className="flex h-full w-full flex-col">
          <WidgetHeader icon="train" label={line.name} accent={line.accent} />
          <WidgetMessage>Pick a station in settings.</WidgetMessage>
        </div>
      );
    }
    return <Departures line={line} size={size} from={origin} to={destination} />;
  }

  const options = railOptions(line.railroad);
  return {
    meta: {
      id,
      name: line.name,
      tagline,
      description,
      category: "information",
      icon: "train",
      accent: line.accent,
      tags,
      sizes: ["small", "medium", "large"],
      defaultSize: "medium",
    },
    defaultConfig: { from, to },
    configFields: [
      { kind: "search", key: "from", label: "From", options, placeholder: "Search stations" },
      { kind: "search", key: "to", label: "To", options, placeholder: "Search stations" },
    ],
    View: RailView,
  };
}

export const lirrWidget = railWidget({
  line: { railroad: "lirr", name: "LIRR", accent: "#30b0c7" },
  id: "system.lirr",
  tagline: "Next Long Island Rail Road trains for your trip.",
  description:
    "Live departures from the MTA between two Long Island Rail Road stations, with arrival times and tracks when announced.",
  tags: ["transit", "train", "lirr", "mta"],
  from: "237",
  to: "102",
});

export const metroNorthWidget = railWidget({
  line: { railroad: "mnr", name: "Metro-North", accent: "#ff375f" },
  id: "system.metronorth",
  tagline: "Next Metro-North trains for your trip.",
  description:
    "Live departures from the MTA between two Metro-North stations, with arrival times and tracks when announced.",
  tags: ["transit", "train", "metro-north", "mta"],
  from: "1",
  to: "4",
});
