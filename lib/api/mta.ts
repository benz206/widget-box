import { findSubwayStation, SUBWAY_ROUTES, type Railroad } from "@/lib/mta/stations";
import { cached } from "./cache";
import { decodeFeed, type Feed, type StopTime, type Trip } from "./gtfs-rt";
import { recordRequest } from "./usage";

const BASE = "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds/";
const SHARE_MS = 15_000;
const CACHE_MS = 20_000;
export const GRACE_MS = 30_000;

const SUBWAY_FEEDS = [
  { path: "nyct%2Fgtfs", lines: "1 2 3 4 5 6 7 S" },
  { path: "nyct%2Fgtfs-ace", lines: "A C E S" },
  { path: "nyct%2Fgtfs-bdfm", lines: "B D F M S" },
  { path: "nyct%2Fgtfs-g", lines: "G" },
  { path: "nyct%2Fgtfs-jz", lines: "J Z" },
  { path: "nyct%2Fgtfs-nqrw", lines: "N Q R W" },
  { path: "nyct%2Fgtfs-l", lines: "L" },
  { path: "nyct%2Fgtfs-si", lines: "SIR" },
];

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

const LINE_LABELS = new Set(Object.values(SUBWAY_ROUTES).map((route) => route.label));

export function unknownLines(lines: string[]): string[] {
  return lines.filter((line) => !LINE_LABELS.has(line));
}

const stationOf = (stop: StopTime) => findSubwayStation(stop.stopId.slice(0, -1));
const served = (trip: Trip) => (trip.canceled ? [] : trip.stops.filter((stop) => !stop.skipped));

export function subwayArrivals(
  feeds: Feed[],
  stationId: string,
  direction: DirectionChoice,
  lines: string[],
  now: number
): Arrival[] {
  const wanted = new Set(lines);
  const directions: Direction[] = direction === "both" ? ["N", "S"] : [direction];
  const arrivals: Arrival[] = [];
  for (const feed of feeds) {
    for (const trip of feed.trips) {
      const label = SUBWAY_ROUTES[trip.routeId]?.label;
      if (wanted.size && (!label || !wanted.has(label))) continue;
      const stops = served(trip);
      const end = stops.findLastIndex((stop) => stationOf(stop) !== undefined);
      if (end < 0) continue;
      const headsign = stationOf(stops[end])?.name ?? null;
      stops.slice(0, end).forEach((stop) => {
        const match = directions.find((d) => stop.stopId === stationId + d);
        if (!match) return;
        const time = stop.arrival ?? stop.departure;
        if (time === undefined || time < now - GRACE_MS) return;
        arrivals.push({ tripId: trip.tripId, routeId: trip.routeId, direction: match, time, headsign });
      });
    }
  }
  return arrivals.sort((a, b) => a.time - b.time);
}

export function railDepartures(feed: Feed, fromId: string, toId: string, now: number): Departure[] {
  const departures: Departure[] = [];
  for (const trip of feed.trips) {
    const stops = served(trip);
    const from = stops.findIndex((stop) => stop.stopId === fromId);
    if (from < 0) continue;
    const to = stops.findIndex((stop, i) => i > from && stop.stopId === toId);
    if (to < 0) continue;
    const origin = stops[from];
    const destination = stops[to];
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

async function loadFeed(path: string): Promise<Feed> {
  try {
    return await shared(path);
  } catch (error) {
    console.error(`MTA feed ${path} failed:`, error);
    throw new Error("Transit data unavailable", { cause: error });
  }
}

export type FeedResult = { lines: string; result: PromiseSettledResult<Feed> };

export function partialFeeds(results: FeedResult[]): { feeds: Feed[]; missing: string[] } {
  const feeds: Feed[] = [];
  const missing: string[] = [];
  const reasons: unknown[] = [];
  for (const { lines, result } of results) {
    if (result.status === "fulfilled") {
      feeds.push(result.value);
    } else {
      missing.push(lines);
      reasons.push(result.reason);
    }
  }
  if (feeds.length === 0) throw new Error("Transit data unavailable", { cause: reasons });
  return { feeds, missing };
}

async function loadSubwayFeeds(): Promise<{ feeds: Feed[]; missing: string[] }> {
  const settled = await Promise.allSettled(SUBWAY_FEEDS.map((feed) => shared(feed.path)));
  const results = SUBWAY_FEEDS.map((feed, i): FeedResult => {
    const result = settled[i];
    if (result.status === "rejected") console.error(`MTA feed ${feed.path} failed:`, result.reason);
    return { lines: feed.lines, result };
  });
  return partialFeeds(results);
}

export type SubwayTrip = { stationId: string; direction: DirectionChoice; lines: string[] };

export function subwayKey({ stationId, direction, lines }: SubwayTrip): string {
  return `mta:subway:v2:${stationId}:${direction}:${lines.join(",")}`;
}

export type SubwayResponse = { arrivals: Arrival[]; missing: string[] };

export function fetchSubway(trip: SubwayTrip): Promise<SubwayResponse> {
  return cached(subwayKey(trip), CACHE_MS, async () => {
    const { feeds, missing } = await loadSubwayFeeds();
    return { arrivals: subwayArrivals(feeds, trip.stationId, trip.direction, trip.lines, Date.now()), missing };
  });
}

export type RailTrip = { railroad: Railroad; fromId: string; toId: string };

export function railKey({ railroad, fromId, toId }: RailTrip): string {
  return `mta:${railroad}:${fromId}:${toId}`;
}

export function fetchRail(trip: RailTrip): Promise<Departure[]> {
  return cached(railKey(trip), CACHE_MS, async () => {
    const feed = await loadFeed(RAIL_FEEDS[trip.railroad]);
    return railDepartures(feed, trip.fromId, trip.toId, Date.now());
  });
}
