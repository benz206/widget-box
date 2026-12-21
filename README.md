# Widget Box

A Chrome new tab page: an Unsplash photo, a big clock, a search box, and a grid
of small, glanceable widgets — the weather, markets, a focus timer, a note —
that you rearrange yourself.

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/ppokcfoigaijomaclaemoomjoeleaoak?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/widget-box/ppokcfoigaijomaclaemoomjoeleaoak)

![Widget Box in the centered layout, with weather, markets, calendar, focus timer, sky, and system widgets over a mountain photo](store-assets/1-dashboard.png)

<p>
  <img src="store-assets/2-split-dark.png" width="49%" alt="Split layout in dark mode with a fuller grid of widgets">
  <img src="store-assets/3-library.png" width="49%" alt="The widget library, with filters by category and a preview of each widget">
</p>

## Features

- **30 widgets.** Weather, air quality, daylight, and moon phase for any city;
  market quotes and currency conversion; live subway, LIRR, and Metro-North
  trains for the trips you take; a focus timer, countdowns, world
  clocks, and a calendar; notes and a daily note; battery, CPU, memory,
  network, and open tabs for this computer; "on this day", a breathing guide,
  ambient sounds, a pet, and Spotify "now playing".
- **Arrange it yourself.** Drag widgets anywhere on the grid, in small, medium,
  or large, and add as many copies as you like — each keeps its own settings.
- **Backgrounds from Unsplash or your own photos.** A curated topic, a mix,
  your own search, or only My photos (Unsplash favorites plus images you add
  from your computer), changing every 15 minutes, hour, or day. Your own photos
  work without an Unsplash key.
- **Three layouts, light and dark.** Centered, left-aligned, or split, following
  your system appearance unless you pick one.
- **Stays on your device.** No account, no analytics, no server. Layout, notes,
  and keys live in this browser; see the [privacy policy](docs/privacy.md).

## Install

Get it from the
[Chrome Web Store](https://chromewebstore.google.com/detail/widget-box/ppokcfoigaijomaclaemoomjoeleaoak)
and open a new tab. A short setup picks a starter layout.

Two widgets need a key of your own:

- **Photos:** create an app at <https://unsplash.com/developers> and paste its
  access key into **Settings → Background**. Without one, add photos of your
  own under **My photos** there; with neither, the page shows a plain gradient.
- **Spotify:** create an app at <https://developer.spotify.com/dashboard>, add
  the redirect URI shown in **Settings → Spotify**
  (`https://ppokcfoigaijomaclaemoomjoeleaoak.chromiumapp.org/` for the store
  version), and paste its client ID there.

## Development

```bash
bun install
bun run build
```

Then open `chrome://extensions`, turn on **Developer mode**, choose **Load
unpacked**, and pick the `dist` folder. It works the same in Edge, Brave, and Arc.

API keys are entered under **Settings → Background** (Unsplash) and
**Settings → Spotify**, and kept in `localStorage`. For your own builds,
`.env.local` can supply defaults
(`VITE_UNSPLASH_ACCESS_KEY`, `VITE_SPOTIFY_CLIENT_ID`); these are compiled into
the bundle, so leave them out of anything you hand to other people.

The manifest carries a fixed `key`, so the extension ID is always
`llankfngdeihcpaihlahfkalpmpkhlml` wherever `dist` is loaded from.

While working on it, `bun run watch` rebuilds `dist` on save; press reload on
the extension's card and open a new tab. `bun dev` serves the page at
<http://localhost:5173> for quick layout work, though search falls back to
Google there and Markets cannot reach Yahoo without the extension's host
permission.

## How it works

A widget is a single client component that owns its own data:

```ts
export const clockWidget: WidgetDefinition = {
  meta: { id: "system.clock", name: "Clock", sizes: [...], ... },
  defaultConfig: { hour12: true },
  configFields: [{ kind: "toggle", key: "hour12", label: "12-hour time" }],
  View: ClockView,
};
```

- `meta` drives the widget library listing, the icon, and the allowed sizes.
- `configFields` are rendered into settings forms automatically — declare a
  field and the settings popover and the add-widget drawer both pick it up.
- `View` receives `{ instanceId, size, config }` and renders the tile's
  interior. The frame, padding, drag handling, and edit affordances are
  supplied around it.

Register new widgets in `lib/widgets/system/index.ts`.

Widgets that hold state across reloads — a running timer, a note, a pet — use
`useWidgetState(instanceId, key, initial)`, which is scoped per instance and
cleaned up when that instance is removed.

### Layout

Grid spans follow iOS proportions: `small` is 1×1, `medium` is 2×1, `large` is
2×2, on a six-column square grid. Below 720px the grid reflows to two columns
and drag is disabled, since coordinates stop meaning anything there.

The dashboard lives in `localStorage` under `widget-box:dashboard:v1`. It is
versioned and migrated on read, so changing the size model does not strand an
existing layout.

### Data

Widgets fetch straight from the page, through `useRemote(key, fetcher)`:

| Module | Used by | Upstream | Cached for |
| --- | --- | --- | --- |
| `lib/api/weather.ts` | Weather, Sky | Open-Meteo forecast + geocoding, no key needed | 15 min (places: 1 day) |
| `lib/api/markets.ts` | Markets | Yahoo Finance chart endpoint | 1 min |
| `lib/api/mta.ts` | Subway, LIRR, Metro-North | MTA GTFS-Realtime feeds, no key needed | 20 s (each feed shared for 15 s) |

Responses are cached in `localStorage`, so opening a tab does not refetch
anything still fresh; **Refresh widget data** in settings clears that cache. Yahoo sends no CORS headers; the manifest's host
permission is what lets the extension page read it. Failures degrade to a
readable message inside the tile rather than to an empty box.

## Backdrop

Photos come from [Unsplash](https://unsplash.com) using the access key from
Settings (or `.env.local`). Without a key it rotates through the photos you
add yourself, or falls back to the plain gradient when there are none.

`lib/api/unsplash.ts` asks for 30 random landscape photos at a time — from a
curated topic, a mix, or your own search — and keeps them as a queue in
`localStorage`. A photo stays for at least 15 minutes (or an hour, or a day),
and a tab left open crossfades to the next one when it is due. The photo on
screen and the next two are stored in Cache Storage, so opening a tab reads them
from disk rather than the network; anything else is pruned. The queue refills in
the background when it runs low.

The ♥ by the credit saves the photo on screen to **My photos** (kept in
`localStorage`), next to images you add from your computer, which are stored
in IndexedDB and downscaled past 3840 px. **Only show my photos** shuffles
through them without calling Unsplash at all, and picking one in Settings opens
a full-size preview.

Settings also cover motion (a slow drift, optionally following the pointer),
dim, and blur, plus widget opacity and frost. **Next photo** and the ↻ by the
credit skip ahead; **Fetch new photos** drops the queue for a fresh set.
**Usage and limits** shows Unsplash's remaining hourly requests (read from its
rate-limit headers), queued and cached photos, and how many requests Open-Meteo,
Yahoo, and the MTA got today.

Per Unsplash's guidelines, images are hotlinked from their CDN, the credit names
and links the photographer and Unsplash, and the download endpoint is pinged
whenever a photo is shown.

## Spotify

The Spotify widget and the bottom-right "now playing" card read
`/me/player/currently-playing` every 5 seconds while the tab is visible. Each
user creates an app at <https://developer.spotify.com/dashboard>, adds the
extension's `chromiumapp.org` redirect URI —
`https://ppokcfoigaijomaclaemoomjoeleaoak.chromiumapp.org/` for the store
version, `https://llankfngdeihcpaihlahfkalpmpkhlml.chromiumapp.org/` for an
unpacked build — and pastes its client ID into Settings. Sign-in uses PKCE
through `chrome.identity`, so no client secret is involved and it only works
inside the extension, not under `bun dev`. Apps in Spotify's development mode
only accept accounts added to the app's user list.

## Appearance

Settings → General picks a layout: **Centered**, **Left** (the clock,
search, and grid aligned left), or **Split** (the clock and search in a
sticky column beside the grid, from 960px up).

Light and dark are both first-class. Colours are semantic tokens (`--label`,
`--fill`, `--separator`, …) defined in `app/globals.css` rather than
per-component overrides, so a component almost never needs a `dark:` variant.
The appearance follows the OS unless overridden, and resolves before first
paint.

The interface is set in Inter (bundled, not fetched) on a 4px grid with small
radii and 1px borders.
Shared primitives live in `app/components/ui` (`Button`, `Badge`, `Field`,
`PageHeader`, `FilterPills`, `Segmented`, `ConfirmDialog`), backed by plain
classes in `globals.css` (`.btn`, `.badge`, `.input`, `.card`, `.data-table`,
`.drawer`, …).

## Structure

There is one page, `newtab.html`, rendered by `app/NewTab.tsx`. The widget
library (`Library`), settings drawer (`Settings`), and onboarding (`Setup`)
open over it as overlays rather than routes; setup opens by itself the first
time. Extension pages allow only same-origin scripts, so the appearance
bootstrap is `public/appearance.js` rather than an inline script.
`public/manifest.json` and the icons are copied into `dist` as-is.

## Publishing

Widget Box is live on the
[Chrome Web Store](https://chromewebstore.google.com/detail/widget-box/ppokcfoigaijomaclaemoomjoeleaoak)
as `ppokcfoigaijomaclaemoomjoeleaoak`.

`bun run package` builds the Chrome Web Store upload at
`release/widget-box.zip`. It is a clean build into its own folder that ignores
every `.env` file and drops the manifest `key`, so no personal keys or dev ID
ship with it; `dist` is left alone.

- `CHROMEWEBSTORE.md` holds the listing copy, permission justifications, and
  data-use answers to paste into the developer dashboard, plus the version
  history.
- `store-assets/` has the 1280×800 screenshots and the 440×280 promo tile.
- `docs/privacy.md` is the privacy policy, served by GitHub Pages at
  <https://benz206.github.io/widget-box/privacy>.

For each release, bump `version` in both `public/manifest.json` and
`package.json` (CI fails if they differ), run
`bun run package`, upload the zip, and add a row to the version history, then
submit it for review in the developer dashboard. Installed copies update
themselves once it is approved.
