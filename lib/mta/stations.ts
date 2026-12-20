import type { ConfigOption } from "@/lib/widgets/types";
import data from "./stations.json";

export type SubwayRoute = { label: string; color: string; textColor: string };
export type SubwayStation = {
  id: string;
  name: string;
  borough: string;
  lines: string;
  routeIds: string[];
  north: string;
  south: string;
};

export type Railroad = "lirr" | "mnr";
export type RailRoute = { name: string; color: string; textColor: string };
export type RailStation = { id: string; name: string };
type RailData = { routes: Record<string, RailRoute>; stations: RailStation[] };

function toSubwayStation(row: string[]): SubwayStation {
  const [id, name, borough, lines, routeIds, north, south] = row;
  if (row.length !== 7) throw new Error(`Malformed subway station ${id}`);
  return { id, name, borough, lines, routeIds: routeIds ? routeIds.split(" ") : [], north, south };
}

function toRailStation(row: string[]): RailStation {
  const [id, name] = row;
  if (row.length !== 2) throw new Error(`Malformed rail station ${id}`);
  return { id, name };
}

export const SUBWAY_ROUTES: Record<string, SubwayRoute> = data.subway.routes;
export const SUBWAY_STATIONS: SubwayStation[] = data.subway.stations.map(toSubwayStation);

const lirrRoutes: Record<string, RailRoute> = data.lirr.routes;
const mnrRoutes: Record<string, RailRoute> = data.mnr.routes;
export const RAILROADS: Record<Railroad, RailData> = {
  lirr: { routes: lirrRoutes, stations: data.lirr.stations.map(toRailStation) },
  mnr: { routes: mnrRoutes, stations: data.mnr.stations.map(toRailStation) },
};

const subwayById = new Map(SUBWAY_STATIONS.map((station) => [station.id, station]));

export function findSubwayStation(id: string): SubwayStation | undefined {
  return subwayById.get(id);
}

export function findRailStation(railroad: Railroad, id: string): RailStation | undefined {
  return RAILROADS[railroad].stations.find((station) => station.id === id);
}

function subwayOptions(): ConfigOption[] {
  const labels = SUBWAY_STATIONS.map((station) => `${station.name} (${station.lines})`);
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return SUBWAY_STATIONS.map((station, i) => {
    const label = labels[i];
    return { value: station.id, label: counts.get(label) === 1 ? label : `${label}, ${station.borough}` };
  });
}

export const SUBWAY_OPTIONS: ConfigOption[] = subwayOptions();

export function railOptions(railroad: Railroad): ConfigOption[] {
  return RAILROADS[railroad].stations.map((station) => ({ value: station.id, label: station.name }));
}
