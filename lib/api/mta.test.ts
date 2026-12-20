import assert from "node:assert/strict";
import { test } from "node:test";
import { SUBWAY_STATIONS } from "@/lib/mta/stations";
import type { Feed, StopTime, Trip } from "./gtfs-rt";
import { railDepartures, subwayArrivals, subwayFeedPaths } from "./mta";

const NOW = 1_797_000_000_000;
const MIN = 60_000;

const trip = (tripId: string, routeId: string, stops: StopTime[]): Trip => ({ tripId, routeId, stops });
const at = (stopId: string, minutes: number, track?: string): StopTime => {
  const stop: StopTime = { stopId, arrival: NOW + minutes * MIN, departure: NOW + minutes * MIN };
  if (track) stop.track = track;
  return stop;
};
const feed = (...trips: Trip[]): Feed => ({ timestamp: NOW, trips });

test("subway arrivals keep the chosen direction and name the last stop", () => {
  const feeds = [
    feed(
      trip("down", "1", [at("127S", 3), at("128S", 5), at("142S", 20)]),
      trip("up", "1", [at("127N", 4), at("101N", 40)])
    ),
  ];

  const south = subwayArrivals(feeds, "127", "S", [], NOW);
  assert.deepEqual(south, [
    { tripId: "down", routeId: "1", direction: "S", time: NOW + 3 * MIN, headsign: "South Ferry" },
  ]);

  const both = subwayArrivals(feeds, "127", "both", [], NOW);
  assert.deepEqual(
    both.map((a) => [a.tripId, a.direction, a.headsign]),
    [
      ["down", "S", "South Ferry"],
      ["up", "N", "Van Cortlandt Park-242 St"],
    ]
  );
});

test("subway arrivals honor the line filter, including express variants", () => {
  const feeds = [
    feed(
      trip("local", "1", [at("127S", 2), at("142S", 20)]),
      trip("express", "2", [at("127S", 3), at("142S", 20)]),
      trip("diamond", "6X", [at("631S", 4), at("640S", 20)])
    ),
  ];

  assert.deepEqual(
    subwayArrivals(feeds, "127", "S", ["2"], NOW).map((a) => a.tripId),
    ["express"]
  );
  assert.deepEqual(
    subwayArrivals(feeds, "631", "S", ["6"], NOW).map((a) => a.tripId),
    ["diamond"]
  );
});

test("subway arrivals drop past trains and trains that end at the station", () => {
  const feeds = [
    feed(
      trip("gone", "1", [at("127S", -2), at("142S", 20)]),
      trip("boarding", "1", [{ stopId: "127S", arrival: NOW - 10_000 }, at("142S", 20)]),
      trip("terminating", "1", [at("120S", 1), at("127S", 5)])
    ),
  ];

  assert.deepEqual(
    subwayArrivals(feeds, "127", "S", [], NOW).map((a) => a.tripId),
    ["boarding"]
  );
});

test("subway arrivals merge several feeds in time order", () => {
  const feeds = [
    feed(trip("a1", "1", [at("127S", 6), at("142S", 20)]), trip("a2", "1", [at("127S", 1), at("142S", 20)])),
    feed(trip("b1", "F", [at("127S", 4), at("142S", 20)])),
  ];

  assert.deepEqual(
    subwayArrivals(feeds, "127", "S", [], NOW).map((a) => a.tripId),
    ["a2", "b1", "a1"]
  );
});

test("subway feeds cover every station's routes and the line filter", () => {
  for (const station of SUBWAY_STATIONS) assert.doesNotThrow(() => subwayFeedPaths(station.routeIds, []), station.id);
  assert.deepEqual(subwayFeedPaths(["N", "Q", "R", "W"], ["F"]).sort(), ["nyct%2Fgtfs-bdfm", "nyct%2Fgtfs-nqrw"]);
});

test("rail departures need the origin before the destination", () => {
  const departures = railDepartures(
    feed(
      trip("outbound", "1", [at("237", 5, "17"), at("214", 15), at("102", 21)]),
      trip("inbound", "1", [at("102", 3), at("237", 25)]),
      trip("elsewhere", "9", [at("237", 7), at("8", 30)]),
      trip("left", "1", [at("237", -1), at("102", 15)]),
      trip("later", "4", [at("237", 9), at("102", 29)])
    ),
    "237",
    "102",
    NOW
  );

  assert.deepEqual(departures, [
    { tripId: "outbound", routeId: "1", departure: NOW + 5 * MIN, arrival: NOW + 21 * MIN, track: "17" },
    { tripId: "later", routeId: "4", departure: NOW + 9 * MIN, arrival: NOW + 29 * MIN },
  ]);
});
