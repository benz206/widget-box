import assert from "node:assert/strict";
import { test } from "node:test";
import type { Feed, StopTime, Trip } from "./gtfs-rt";
import { partialFeeds, railDepartures, subwayArrivals, unknownLines } from "./mta";

const NOW = 1_797_000_000_000;
const MIN = 60_000;

const trip = (tripId: string, routeId: string, stops: StopTime[]): Trip => ({ tripId, routeId, stops });
const at = (stopId: string, minutes: number, track?: string): StopTime => {
  const stop: StopTime = { stopId, arrival: NOW + minutes * MIN, departure: NOW + minutes * MIN };
  if (track) stop.track = track;
  return stop;
};
const feed = (...trips: Trip[]): Feed => ({ trips });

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

test("subway headsigns skip layup stops that are not stations", () => {
  const feeds = [
    feed(
      trip("layup", "R", [at("R16S", 2), at("R45S", 30), at("R60S", 35)]),
      trip("ends here", "R", [at("R15S", 1), at("R16S", 3), at("R60S", 8)])
    ),
  ];

  assert.deepEqual(
    subwayArrivals(feeds, "R16", "S", [], NOW).map((a) => [a.tripId, a.headsign]),
    [["layup", "Bay Ridge-95 St"]]
  );
});

test("subway arrivals drop canceled trips and skipped stops", () => {
  const feeds = [
    feed(
      { ...trip("canceled", "1", [at("127S", 2), at("142S", 20)]), canceled: true },
      trip("skips", "1", [{ ...at("127S", 3), skipped: true }, at("142S", 20)]),
      trip("runs", "1", [at("127S", 4), at("142S", 20)])
    ),
  ];

  assert.deepEqual(
    subwayArrivals(feeds, "127", "S", [], NOW).map((a) => a.tripId),
    ["runs"]
  );
});

test("unknown line labels are reported", () => {
  assert.deepEqual(unknownLines(["A", "SIR", "S", "X", "1 2"]), ["X", "1 2"]);
});

test("rail departures need the origin before the destination", () => {
  const departures = railDepartures(
    feed(
      trip("outbound", "1", [at("237", 5, "17"), at("214", 15), at("102", 21)]),
      trip("inbound", "1", [at("102", 3), at("237", 25)]),
      trip("elsewhere", "9", [at("237", 7), at("8", 30)]),
      trip("left", "1", [at("237", -1), at("102", 15)]),
      trip("later", "4", [at("237", 9), at("102", 29)]),
      { ...trip("canceled", "1", [at("237", 6), at("102", 22)]), canceled: true },
      trip("skips origin", "1", [{ ...at("237", 7), skipped: true }, at("102", 23)]),
      trip("skips destination", "1", [at("237", 8), { ...at("102", 24), skipped: true }])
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

test("partial feeds keep what loaded and name the lines that did not", () => {
  const loaded = feed(trip("a", "A", [at("A27S", 2), at("A55S", 30)]));
  const failed: PromiseSettledResult<Feed> = { status: "rejected", reason: new Error("503") };

  assert.deepEqual(
    partialFeeds([
      { lines: "1 2 3 4 5 6 7 S", result: failed },
      { lines: "A C E S", result: { status: "fulfilled", value: loaded } },
      { lines: "G", result: failed },
    ]),
    { feeds: [loaded], missing: ["1 2 3 4 5 6 7 S", "G"] }
  );
  assert.throws(() => partialFeeds([{ lines: "G", result: failed }]), /Transit data unavailable/);
});
