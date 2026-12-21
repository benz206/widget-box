import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFeed } from "./gtfs-rt";

function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  while (rest >= 128) {
    out.push((rest % 128) + 128);
    rest = Math.floor(rest / 128);
  }
  out.push(rest);
  return out;
}

const tag = (field: number, wire: number) => varint(field * 8 + wire);
const uint = (field: number, value: number) => [...tag(field, 0), ...varint(value)];
const message = (field: number, body: number[]) => [...tag(field, 2), ...varint(body.length), ...body];
const text = (field: number, value: string) => message(field, [...new TextEncoder().encode(value)]);
const fixed64 = (field: number) => [...tag(field, 1), 1, 2, 3, 4, 5, 6, 7, 8];
const fixed32 = (field: number) => [...tag(field, 5), 1, 2, 3, 4];
const event = (seconds: number) => uint(2, seconds);
const negativeDelay = [...tag(1, 0), 0xc4, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01];

const decode = (bytes: number[]) => decodeFeed(new Uint8Array(bytes));

test("decodes nested trip updates and stop times", () => {
  const feed = decode([
    ...message(1, [...text(1, "2.0"), ...uint(3, 1_766_265_300)]),
    ...message(2, [
      ...text(1, "entity-1"),
      ...message(3, [
        ...message(1, [...text(1, "trip-a"), ...text(5, "A")]),
        ...message(2, [...message(2, event(1_766_265_400)), ...text(4, "A10N")]),
        ...message(2, [...message(3, event(1_766_265_500)), ...text(4, "A09N")]),
      ]),
    ]),
  ]);

  assert.deepEqual(feed, {
    trips: [
      {
        tripId: "trip-a",
        routeId: "A",
        stops: [
          { stopId: "A10N", arrival: 1_766_265_400_000 },
          { stopId: "A09N", departure: 1_766_265_500_000 },
        ],
      },
    ],
  });
});

test("decodes times past 32 bits without overflow", () => {
  const seconds = 4_102_444_800;
  const feed = decode(message(2, message(3, message(2, [...text(4, "101S"), ...message(2, event(seconds))]))));

  assert.equal(feed.trips[0].stops[0].arrival, seconds * 1000);
});

test("skips unknown fields of every supported wire type", () => {
  const unknown = [...uint(9, 300), ...fixed64(10), ...text(11, "x"), ...fixed32(12)];
  const feed = decode([
    ...unknown,
    ...message(1, [...unknown, ...uint(3, 100)]),
    ...message(2, [
      ...unknown,
      ...message(3, [
        ...unknown,
        ...message(1, [...text(1, "t"), ...message(1001, [...text(1, "01 0123+ 242/SFT")]), ...text(5, "1")]),
        ...message(2, [...unknown, ...text(4, "101S"), ...message(2, [...negativeDelay, ...event(200)])]),
      ]),
    ]),
  ]);

  assert.deepEqual(feed, {
    trips: [{ tripId: "t", routeId: "1", stops: [{ stopId: "101S", arrival: 200_000 }] }],
  });
});

test("reads the railroad track extension and drops empty tracks", () => {
  const feed = decode(
    message(
      2,
      message(3, [
        ...message(2, [...text(4, "1"), ...message(1005, [...text(1, "29"), ...text(2, "On-Time")])]),
        ...message(2, [...text(4, "4"), ...message(1005, [...text(1, ""), ...text(2, "")])]),
      ])
    )
  );

  assert.deepEqual(feed.trips[0].stops, [{ stopId: "1", track: "29" }, { stopId: "4" }]);
});

test("marks canceled trips and skipped stops", () => {
  const feed = decode([
    ...message(2, message(3, [...message(1, [...text(1, "gone"), ...uint(4, 3)]), ...message(2, text(4, "1"))])),
    ...message(2, message(3, [...message(1, [...text(1, "added"), ...uint(4, 1)]), ...message(2, text(4, "1"))])),
    ...message(2, message(3, [...message(2, [...text(4, "2"), ...uint(5, 1)]), ...message(2, [...text(4, "3"), ...uint(5, 2)])])),
  ]);

  assert.deepEqual(feed.trips, [
    { tripId: "gone", routeId: "", canceled: true, stops: [{ stopId: "1" }] },
    { tripId: "added", routeId: "", stops: [{ stopId: "1" }] },
    { tripId: "", routeId: "", stops: [{ stopId: "2", skipped: true }, { stopId: "3" }] },
  ]);
});

test("keeps trip updates with no stops and ignores entities without one", () => {
  const feed = decode([
    ...message(2, [...text(1, "vehicle"), ...message(4, text(1, "x"))]),
    ...message(2, message(3, message(1, text(1, "empty")))),
  ]);

  assert.deepEqual(feed.trips, [{ tripId: "empty", routeId: "", stops: [] }]);
});

test("throws on malformed input", () => {
  const cases: [string, number[]][] = [
    ["truncated varint", [0x08, 0x80]],
    ["length past the end", [...tag(2, 2), 5, 1, 2]],
    ["truncated fixed64", [...tag(9, 1), 1, 2, 3]],
    ["start group", [...tag(9, 3)]],
    ["end group", [...tag(9, 4)]],
    ["wire type 6", [...tag(9, 6)]],
    ["field number 0", [0x00, 0x01]],
    ["known field with the wrong wire type", uint(2, 1)],
    ["time past 2^53", message(2, message(3, message(2, message(2, uint(2, 2 ** 60)))))],
    ["varint over 10 bytes", [0x08, ...new Array(10).fill(0xff), 0x01]],
    ["invalid UTF-8", message(2, message(3, message(1, [...tag(1, 2), 1, 0xff])))],
  ];
  for (const [name, bytes] of cases) {
    assert.throws(() => decode(bytes), Error, name);
  }
});
