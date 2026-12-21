export const REFRESH_MS = 30_000;
export const TICK_MS = 15_000;

const clock = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

export function formatTime(ms: number): string {
  return clock.format(ms);
}

export function minutesUntil(ms: number, now: number): number {
  return Math.max(0, Math.round((ms - now) / 60_000));
}

export function formatEta(ms: number, now: number): string {
  const minutes = minutesUntil(ms, now);
  return minutes < 1 ? "Now" : `${minutes} min`;
}

export function formatLeaves(ms: number, now: number): string {
  const minutes = minutesUntil(ms, now);
  return minutes < 1 ? "Leaving now" : `in ${minutes} min`;
}
