import { findSubwayStation, SUBWAY_ROUTES, type Railroad } from "@/lib/mta/stations";
import { cached } from "./cache";
import { decodeFeed, type Feed, type StopTime } from "./gtfs-rt";
import { recordRequest } from "./usage";

const BASE = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/";
const SHARE_MS = 15_000;
const CACHE_MS = 20_000;
export const GRACE_MS = 30_000;

const FEED_ROUTES: Record<string, string[]> = {
  "nyct%2Fgtfs": ["1", "2", "3", "4", "5", "6", "6X", "7", "7X", "GS"],
  "nyct%2Fgtfs-ace": ["A", "C", "E", "H"],
  "nyct%2Fgtfs-bdfm": ["B", "D", "F", "FX", "M", "FS"],
  "nyct%2Fgtfs-g": ["G"],
  "nyct%2Fgtfs-jz": ["J", "Z"],
  "nyct%2Fgtfs-nqrw": ["N", "Q", "R", "W"],
  "nyct%2Fgtfs-l": ["L"],
  "nyct%2Fgtfs-si": ["SI"],
};

const SUBWAY_FEEDS = new Map(
  Object.entries(FEED_ROUTES).flatMap(([path, routes]) => routes.map((route): [string, string] => [route, path]))
);

const RAIL_FEEDS: Record<Railroad, string> = {
  lirr: "lirr%2Fgtfs-lirr",
  mnr: "mnr%2Fgtfs-mnr",
};

export type Direction = "N" | "S";
export type DirectionChoice = Direction | "both";

export type Arrival = {
  tripId: string;
  routeId: string;
  direction: Direction;
  time: number;
  headsign: string | null;
};

export type Departure = {
  tripId: string;
  routeId: string;
  departure: number;
  arrival: number;
  track?: string;
};

function routeIdsForLines(lines: string[]): string[] {
  const wanted = new Set(lines.map((line) => line.toUpperCase()));
  return Object.entries(SUBWAY_ROUTES)
    .filter(([, route]) => wanted.has(route.label))
    .map(([id]) => id);
}

export function subwayFeedPaths(stationRouteIds: string[], lines: string[]): string[] {
  const paths = new Set<string>();
  for (const routeId of [...stationRouteIds, ...routeIdsForLines(lines)]) {
    const path = SUBWAY_FEEDS.get(routeId);
    if (!path) throw new Error(`No feed for route ${routeId}`);
    paths.add(path);
  }
  return [...paths];
}

function headsign(stops: StopTime[]): string | null {
  const last = stops[stops.length - 1];
  return findSubwayStation(last.stopId.slice(0, -1))?.name ?? null;
}

export function subwayArrivals(
  feeds: Feed[],
  stationId: string,
  direction: DirectionChoice,
  lines: string[],
  now: number
): Arrival[] {
  const routeIds = new Set(routeIdsForLines(lines));
  const directions: Direction[] = direction === "both" ? ["N", "S"] : [direction];
  const arrivals: Arrival[] = [];
  for (const feed of feeds) {
    for (const trip of feed.trips) {
      if (lines.length && !routeIds.has(trip.routeId)) continue;
      trip.stops.forEach((stop, i) => {
        const match = directions.find((d) => stop.stopId === stationId + d);
        if (!match || i === trip.stops.length - 1) return;
        const time = stop.arrival ?? stop.departure;
        if (time === undefined || time < now - GRACE_MS) return;
        arrivals.push({
          tripId: trip.tripId,
          routeId: trip.routeId,
          direction: match,
          time,
          headsign: headsign(trip.stops),
        });
      });
    }
  }
  return arrivals.sort((a, b) => a.time - b.time);
}

export function railDepartures(feed: Feed, fromId: string, toId: string, now: number): Departure[] {
  const departures: Departure[] = [];
  for (const trip of feed.trips) {
    const from = trip.stops.findIndex((stop) => stop.stopId === fromId);
    if (from < 0) continue;
    const to = trip.stops.findIndex((stop, i) => i > from && stop.stopId === toId);
    if (to < 0) continue;
    const origin = trip.stops[from];
    const destination = trip.stops[to];
    const departure = origin.departure ?? origin.arrival;
    const arrival = destination.arrival ?? destination.departure;
    if (departure === undefined || arrival === undefined || departure < now - GRACE_MS) continue;
    const row: Departure = { tripId: trip.tripId, routeId: trip.routeId, departure, arrival };
    if (origin.track) row.track = origin.track;
    departures.push(row);
  }
  return departures.sort((a, b) => a.departure - b.departure);
}

async function download(path: string): Promise<Feed> {
  const res = await fetch(BASE + path);
  recordRequest("mta");
  if (!res.ok) throw new Error(`MTA feed ${path} returned ${res.status}`);
  return decodeFeed(new Uint8Array(await res.arrayBuffer()));
}

const recent = new Map<string, { at: number; feed: Promise<Feed> }>();

function shared(path: string): Promise<Feed> {
  const hit = recent.get(path);
  if (hit && Date.now() - hit.at < SHARE_MS) return hit.feed;
  const entry = { at: Date.now(), feed: download(path) };
  recent.set(path, entry);
  entry.feed.catch(() => {
    if (recent.get(path) === entry) recent.delete(path);
  });
  return entry.feed;
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function loadFeeds(paths: string[], signal: AbortSignal): Promise<Feed[]> {
  try {
    return await Promise.all(paths.map((path) => abortable(shared(path), signal)));
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    console.error("MTA feed failed:", error);
    throw new Error("Transit data unavailable", { cause: error });
  }
}

export type SubwayTrip = { stationId: string; direction: DirectionChoice; lines: string[] };

export function subwayKey({ stationId, direction, lines }: SubwayTrip): string {
  return `mta:subway:${stationId}:${direction}:${lines.join(",")}`;
}

export function fetchSubway(trip: SubwayTrip, signal: AbortSignal): Promise<Arrival[]> {
  return cached(subwayKey(trip), CACHE_MS, async () => {
    const station = findSubwayStation(trip.stationId);
    if (!station) throw new Error("Unknown station");
    const feeds = await loadFeeds(subwayFeedPaths(station.routeIds, trip.lines), signal);
    return subwayArrivals(feeds, station.id, trip.direction, trip.lines, Date.now());
  });
}

export type RailTrip = { railroad: Railroad; fromId: string; toId: string };

export function railKey({ railroad, fromId, toId }: RailTrip): string {
  return `mta:${railroad}:${fromId}:${toId}`;
}

export function fetchRail(trip: RailTrip, signal: AbortSignal): Promise<Departure[]> {
  return cached(railKey(trip), CACHE_MS, async () => {
    const [feed] = await loadFeeds([RAIL_FEEDS[trip.railroad]], signal);
    return railDepartures(feed, trip.fromId, trip.toId, Date.now());
  });
}
