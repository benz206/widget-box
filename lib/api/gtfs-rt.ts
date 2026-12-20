export type StopTime = { stopId: string; arrival?: number; departure?: number; track?: string };
export type Trip = { tripId: string; routeId: string; stops: StopTime[] };
export type Feed = { timestamp: number | null; trips: Trip[] };

type Field =
  | { number: number; wire: "varint"; value: number }
  | { number: number; wire: "bytes"; value: Uint8Array }
  | { number: number; wire: "fixed" };

const utf8 = new TextDecoder("utf-8", { fatal: true });

function malformed(reason: string): Error {
  return new Error(`Malformed GTFS-Realtime feed: ${reason}`);
}

function* fields(bytes: Uint8Array): Generator<Field> {
  let pos = 0;

  const varint = (): number => {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 10; i++) {
      if (pos >= bytes.length) throw malformed("truncated varint");
      const byte = bytes[pos++];
      value += (byte & 0x7f) * scale;
      if (byte < 0x80) return value;
      scale *= 128;
    }
    throw malformed("varint longer than 10 bytes");
  };

  const skip = (length: number) => {
    if (pos + length > bytes.length) throw malformed("truncated field");
    pos += length;
  };

  while (pos < bytes.length) {
    const tag = varint();
    const number = Math.floor(tag / 8);
    const wire = tag % 8;
    if (number === 0) throw malformed("field number 0");

    if (wire === 0) {
      yield { number, wire: "varint", value: varint() };
    } else if (wire === 2) {
      const length = varint();
      const start = pos;
      skip(length);
      yield { number, wire: "bytes", value: bytes.subarray(start, pos) };
    } else if (wire === 1) {
      skip(8);
      yield { number, wire: "fixed" };
    } else if (wire === 5) {
      skip(4);
      yield { number, wire: "fixed" };
    } else {
      throw malformed(`unsupported wire type ${wire}`);
    }
  }
}

function bytesOf(field: Field): Uint8Array {
  if (field.wire !== "bytes") throw malformed(`field ${field.number} is not length-delimited`);
  return field.value;
}

function varintOf(field: Field): number {
  if (field.wire !== "varint") throw malformed(`field ${field.number} is not a varint`);
  if (!Number.isSafeInteger(field.value)) throw malformed(`field ${field.number} is too large`);
  return field.value;
}

function textOf(field: Field): string {
  return utf8.decode(bytesOf(field));
}

function decodeHeader(bytes: Uint8Array): number | null {
  let timestamp: number | null = null;
  for (const field of fields(bytes)) {
    if (field.number === 3) timestamp = varintOf(field) * 1000;
  }
  return timestamp;
}

function decodeEventTime(bytes: Uint8Array): number | undefined {
  let time: number | undefined;
  for (const field of fields(bytes)) {
    if (field.number === 2) time = varintOf(field) * 1000;
  }
  return time;
}

function decodeTrack(bytes: Uint8Array): string {
  let track = "";
  for (const field of fields(bytes)) {
    if (field.number === 1) track = textOf(field);
  }
  return track;
}

function decodeStopTime(bytes: Uint8Array): StopTime {
  const stop: StopTime = { stopId: "" };
  for (const field of fields(bytes)) {
    if (field.number === 2) {
      const arrival = decodeEventTime(bytesOf(field));
      if (arrival !== undefined) stop.arrival = arrival;
    } else if (field.number === 3) {
      const departure = decodeEventTime(bytesOf(field));
      if (departure !== undefined) stop.departure = departure;
    } else if (field.number === 4) {
      stop.stopId = textOf(field);
    } else if (field.number === 1005) {
      const track = decodeTrack(bytesOf(field));
      if (track) stop.track = track;
    }
  }
  return stop;
}

function decodeTripUpdate(bytes: Uint8Array): Trip {
  const trip: Trip = { tripId: "", routeId: "", stops: [] };
  for (const field of fields(bytes)) {
    if (field.number === 1) {
      for (const descriptor of fields(bytesOf(field))) {
        if (descriptor.number === 1) trip.tripId = textOf(descriptor);
        if (descriptor.number === 5) trip.routeId = textOf(descriptor);
      }
    } else if (field.number === 2) {
      trip.stops.push(decodeStopTime(bytesOf(field)));
    }
  }
  return trip;
}

export function decodeFeed(bytes: Uint8Array): Feed {
  const feed: Feed = { timestamp: null, trips: [] };
  for (const field of fields(bytes)) {
    if (field.number === 1) {
      feed.timestamp = decodeHeader(bytesOf(field));
    } else if (field.number === 2) {
      for (const entity of fields(bytesOf(field))) {
        if (entity.number === 3) feed.trips.push(decodeTripUpdate(bytesOf(entity)));
      }
    }
  }
  return feed;
}
