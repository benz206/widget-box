// Regenerates lib/mta/stations.json from the MTA's static GTFS feeds (subway,
// LIRR, Metro-North) and the data.ny.gov Stations dataset. Stations are
// written as tuples to keep the bundle small; lib/mta/stations.ts reads them.
// Needs `unzip`. Run with `bun scripts/mta-stations.ts`.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const GTFS = "https://rrgtfsfeeds.s3.amazonaws.com";
const STATIONS_CSV = "https://data.ny.gov/resource/39hk-dx4f.csv?$limit=1000";
const OUT = new URL("../lib/mta/stations.json", import.meta.url);

const BOROUGHS: Record<string, string> = {
  M: "Manhattan",
  Bk: "Brooklyn",
  Q: "Queens",
  Bx: "The Bronx",
  SI: "Staten Island",
};

type Row = Record<string, string>;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function readCsv(path: string, columns: string[]): Row[] {
  const [header, ...body] = parseCsv(readFileSync(path, "utf8"));
  if (!header) throw new Error(`${path} is empty`);
  const missing = columns.filter((column) => !header.includes(column));
  if (missing.length) throw new Error(`${path} lacks ${missing.join(", ")}`);
  return body.map((cells, line) => {
    if (cells.length !== header.length) throw new Error(`${path}:${line + 2} has ${cells.length} cells`);
    return Object.fromEntries(header.map((name, i) => [name, cells[i]]));
  });
}

async function download(url: string, path: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  writeFileSync(path, new Uint8Array(await res.arrayBuffer()));
}

async function downloadGtfs(dir: string, name: string): Promise<string> {
  const zip = join(dir, `${name}.zip`);
  await download(`${GTFS}/${name}.zip`, zip);
  const out = join(dir, name);
  execFileSync("unzip", ["-q", "-o", zip, "-d", out]);
  return out;
}

const hex = (color: string) => `#${color.toUpperCase()}`;

function subway(dir: string, stationsCsv: string) {
  const routeRows = readCsv(join(dir, "routes.txt"), ["route_id", "route_short_name", "route_color", "route_text_color"]);
  const order = routeRows.map((route) => route.route_id);
  const shortNames = new Map(routeRows.map((route) => [route.route_id, route.route_short_name]));
  const routes = Object.fromEntries(
    routeRows.map((route) => {
      const base = route.route_id.endsWith("X") ? shortNames.get(route.route_id.slice(0, -1)) : undefined;
      return [
        route.route_id,
        {
          label: base ?? route.route_short_name,
          color: hex(route.route_color),
          textColor: hex(route.route_text_color),
        },
      ];
    })
  );

  const parents = new Map(
    readCsv(join(dir, "stops.txt"), ["stop_id", "parent_station"]).map((stop) => [stop.stop_id, stop.parent_station || stop.stop_id])
  );
  const tripRoutes = new Map(readCsv(join(dir, "trips.txt"), ["trip_id", "route_id"]).map((trip) => [trip.trip_id, trip.route_id]));
  const served = new Map<string, Set<string>>();
  for (const stopTime of readCsv(join(dir, "stop_times.txt"), ["trip_id", "stop_id"])) {
    const parent = parents.get(stopTime.stop_id);
    const route = tripRoutes.get(stopTime.trip_id);
    if (!parent || !route) throw new Error(`Unknown stop ${stopTime.stop_id} or trip ${stopTime.trip_id}`);
    const set = served.get(parent) ?? new Set();
    set.add(route);
    served.set(parent, set);
  }

  const stations = readCsv(stationsCsv, [
    "gtfs_stop_id",
    "stop_name",
    "borough",
    "daytime_routes",
    "north_direction_label",
    "south_direction_label",
  ])
    .map((row) => {
      const borough = BOROUGHS[row.borough];
      if (!borough) throw new Error(`Unknown borough ${row.borough} at ${row.gtfs_stop_id}`);
      const routeIds = [...(served.get(row.gtfs_stop_id) ?? [])].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      return [
        row.gtfs_stop_id,
        row.stop_name,
        borough,
        row.daytime_routes,
        routeIds.join(" "),
        row.north_direction_label,
        row.south_direction_label,
      ];
    })
    .sort((a, b) => a[1].localeCompare(b[1]) || a[3].localeCompare(b[3]));

  return { routes, stations };
}

function railroad(dir: string) {
  const routes = Object.fromEntries(
    readCsv(join(dir, "routes.txt"), ["route_id", "route_long_name", "route_color", "route_text_color"]).map((route) => [
      route.route_id,
      { name: route.route_long_name, color: hex(route.route_color), textColor: hex(route.route_text_color) },
    ])
  );
  const passenger = new Set(
    readCsv(join(dir, "stop_times.txt"), ["stop_id", "pickup_type", "drop_off_type"])
      .filter((stopTime) => stopTime.pickup_type !== "1" || stopTime.drop_off_type !== "1")
      .map((stopTime) => stopTime.stop_id)
  );
  const stations = readCsv(join(dir, "stops.txt"), ["stop_id", "stop_name"])
    .filter((stop) => passenger.has(stop.stop_id))
    .map((stop) => [stop.stop_id, stop.stop_name])
    .sort((a, b) => a[1].localeCompare(b[1]));
  return { routes, stations };
}

const work = mkdtempSync(join(tmpdir(), "mta-stations-"));
try {
  const stationsCsv = join(work, "stations.csv");
  const [subwayDir, lirrDir, mnrDir] = await Promise.all([
    downloadGtfs(work, "gtfs_subway"),
    downloadGtfs(work, "gtfslirr"),
    downloadGtfs(work, "gtfsmnr"),
    download(STATIONS_CSV, stationsCsv),
  ]);
  const data = { subway: subway(subwayDir, stationsCsv), lirr: railroad(lirrDir), mnr: railroad(mnrDir) };
  const json = `${JSON.stringify(data)}\n`;
  writeFileSync(OUT, json);
  console.log(`Wrote ${OUT.pathname} (${(json.length / 1024).toFixed(1)} KB)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
