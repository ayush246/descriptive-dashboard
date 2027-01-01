<div align="center">

<img src="public/art/board.webp" width="104" alt="">

# Descriptive Dashboard

**Drop in a spreadsheet. See what happened, why it moved, and what to do next.**

It also analyses 11 free public feeds live, from crypto trades to earthquakes.<br>
Everything runs in your browser: no uploads, no accounts, no API keys.

![Angular 22](https://img.shields.io/badge/Angular-22-1a49c2?logo=angular&logoColor=white)
![Chart.js 4](https://img.shields.io/badge/Chart.js-4-257de0?logo=chartdotjs&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-3D_globe-0e1733?logo=threedotjs&logoColor=white)
![Blender](https://img.shields.io/badge/Blender-art-e8792b?logo=blender&logoColor=white)

[Quick start](#quick-start) · [Features](#features) · [Live feeds](#live-feeds) · [How it works](#how-it-works) · [Performance](#performance)

<img src="docs/overview.webp" alt="The overview: key figures, a list of what needs attention, a globe with recent earthquakes, and a table of all feeds">

</div>

## Quick start

```bash
npm install
npm start
```

Open <http://localhost:4200>. The overview fills with live data as the feeds connect. Then:

1. Open **Sample shop** to explore a full board with made-up sales data.
2. Drop your own CSV, Excel (`.xlsx`) or JSON file anywhere in the window.
3. Press <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> on a Mac) and type the chart you want.

## Features

### A board that explains itself

Each board opens with one sentence: the main number, how it changed, and the next step. Insights sit beside the charts and point out significant changes, declines hidden by a healthy total, outliers, unusual days, concentration and missing data.

<img src="docs/board.webp" alt="The sample shop board: a summary sentence, four key numbers, charts, and a panel of insights with suggested actions">

### Charts with a written takeaway

Each chart says in words what it shows, and comes with a table view, a CSV download and a large view. "What moved" charts split a change into the regions, products or channels behind it.

<img src="docs/charts.webp" alt="Stacked bars, a ranking, a heatmap and a table, each with a written takeaway">

<table>
<tr>
<td width="50%" valign="top">

### Ask for a chart

Type "return rate by product" and see it before you add it. It matches words against your columns and values; it is not an AI model.

<img src="docs/ask.webp" alt="Typing return rate by product shows that chart in the search box">

</td>
<td width="50%" valign="top">

### Turn insights into actions

Give each one an owner, a due date and a status. Import a newer file with the same columns to see how the number has moved since.

<img src="docs/actions.webp" alt="Actions in three columns: to do, in progress and done">

</td>
</tr>
</table>

### And also

- **Globe**: earthquakes, air quality and temperature where they happened. Click a place to open its board. A list next to it works without 3D.
- **Make it yours**: drag, resize, add and remove charts, keep several boards, define ratios, and set whether higher or lower is better.
- **Linked charts**: point at one trend and the others mark the same moment.

## Live feeds

No feed needs a key or an account. The overview analyses them side by side.

|                                                            | Feed                 | Service                                                                 | How it arrives                          |
| ---------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| <img src="public/art/live-crypto.webp" width="36" alt="">  | **Crypto trades**    | [Coinbase Exchange](https://docs.cdp.coinbase.com/exchange)             | WebSocket, history over REST            |
| <img src="public/art/live-bluesky.webp" width="36" alt=""> | **Bluesky posts**    | [Bluesky Jetstream](https://github.com/bluesky-social/jetstream)        | WebSocket, with recent history          |
| <img src="public/art/live-wiki.webp" width="36" alt="">    | **Wikipedia edits**  | [Wikimedia EventStreams](https://stream.wikimedia.org)                  | Server-sent events, with recent history |
| <img src="public/art/live-transit.webp" width="36" alt=""> | **Helsinki transit** | [Helsinki Region Transport](https://digitransit.fi/en/developers/)      | MQTT over WebSocket, no history         |
| <img src="public/art/live-bitcoin.webp" width="36" alt=""> | **Bitcoin payments** | [Blockchain.com](https://www.blockchain.com/explorer/api/api_websocket) | WebSocket, no history                   |
| <img src="public/art/feed-weather.webp" width="36" alt=""> | **World weather**    | [Open-Meteo](https://open-meteo.com)                                    | REST                                    |
| <img src="public/art/feed-air.webp" width="36" alt="">     | **Air quality**      | [Open-Meteo](https://open-meteo.com)                                    | REST                                    |
| <img src="public/art/feed-quakes.webp" width="36" alt="">  | **Earthquakes**      | [US Geological Survey](https://earthquake.usgs.gov)                     | REST                                    |
| <img src="public/art/feed-power.webp" width="36" alt="">   | **UK electricity**   | [NESO Carbon Intensity API](https://carbonintensity.org.uk)             | REST                                    |
| <img src="public/art/feed-fx.webp" width="36" alt="">      | **Exchange rates**   | [Frankfurter](https://frankfurter.dev)                                  | REST                                    |
| <img src="public/art/feed-news.webp" width="36" alt="">    | **Tech news**        | [Hacker News, via Algolia](https://hn.algolia.com/api)                  | REST                                    |

<details>
<summary><b>How feeds are kept, limited and refreshed</b></summary>

- Streams keep up to 30 minutes in memory. Nothing from a stream is saved, and names and texts of posts and edits are dropped on arrival.
- Answers of daily feeds are kept in the browser for 15 minutes, because these services refuse people who ask too often. An older answer, up to a day old, is used when a service refuses.
- Daily feeds stop at the last complete day, because half a day would look like a drop.
- Charts of streams move every few seconds and insights every 10. If a connection drops, the app reconnects, and fetches what it missed where the service has history.
- These are public services with their own terms and limits, and no uptime promise. Check the terms before commercial use. Your browser connects to them directly, so they see your IP address. Files you import are never sent.

To add a feed, write a `LiveSource` or a `SnapshotSource` in `src/app/core/feeds` and list it in `index.ts` (daily ones in `snapshots.ts`).

</details>

## How it works

```mermaid
flowchart LR
  file[Your file] --> data[Dataset]
  live[5 live streams] --> data
  daily[6 daily feeds] --> data
  data --> charts[Charts]
  data --> insights[Insights]
  insights --> summary[Summary]
  insights --> actions[Actions]
```

All of this happens in the browser. The server only delivers the page.

| Path                 | Contents                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/app/core`       | Analysis with no UI: file parsing, queries, insights, question matching. `store.ts` holds the state. |
| `src/app/core/feeds` | One source per feed.                                                                                 |
| `src/app/ui`         | Pages and components. `chart-options.ts` turns results into Chart.js options.                        |
| `blender`            | Scripts that make the 3D art.                                                                        |

**Add a feed:** write a `LiveSource` or a `SnapshotSource` in `src/app/core/feeds`, list it in `index.ts` (daily ones in `snapshots.ts`), and give it a picture named after its id.

<details>
<summary><b>How insights are decided, and what they do not prove</b></summary>

- Periods are whole weeks, so comparisons always cover the same weekdays.
- A change is reported only when it is large next to the normal day-to-day variation (Welch's t above 2.5).
- Insights show where a number moved. They do not prove the cause.
- Dates such as 03/04/2026 are read day-first or month-first based on the whole column. If that does not settle it, the browser language decides. Check the date range under **More > Data and measures**.

</details>

<details>
<summary><b>Where your data is stored</b></summary>

Imported data is kept in IndexedDB, and boards, actions and settings in localStorage. Clearing site data deletes them.

</details>

<details>
<summary><b>Remaking the 3D art in Blender</b></summary>

The globe and the pictures of the feeds are made in [Blender](https://www.blender.org) by the scripts in `blender`. The results are in `public/art`, so Blender is only needed to change them (tested with 5.3):

```bash
blender -b --factory-startup --python blender/objects.py            # pictures; add "-- tram" for one
blender -b --factory-startup --python blender/globe.py              # globe
npx @gltf-transform/cli optimize blender/out/land.glb public/art/land.glb --compress meshopt --simplify false --texture-compress false
```

A new feed needs a picture named after its id: add a function to `objects.py`. The 3D view loads after everything else and draws only when something changes. Without WebGL a still picture takes its place.

</details>

## Performance

Measured on one desktop computer, with made-up data:

| What                                      | Result                                                           |
| ----------------------------------------- | ---------------------------------------------------------------- |
| Import of 500,000 rows (the limit)        | Board after **2.7 s**. The file is read in the background.       |
| Stream of 5,000 messages a second         | No noticeable freezes. The newest 60,000 events are kept.        |
| 60 charts on a board, changing the period | **0.2 s**                                                        |
| Server, 500 connections at once           | About **4,800 pages a second**, slowest 1% in 0.16 s, no errors. |

## Test, build and host

```bash
npm test
npm run build
npm run serve:ssr:descriptive-dashboard   # port 4000, or set PORT
```

For any address other than localhost, add its host name to `security.allowedHosts` in `angular.json` before you build; the server rejects unknown hosts.

## Built with

Angular and Angular Material (MIT), Chart.js and chartjs-chart-matrix (MIT), three.js (MIT), angular-gridster2 (MIT), Papa Parse (MIT), MQTT.js (MIT), read-excel-file (MIT), Lucide icons (ISC), IBM Plex Sans and Archivo (OFL-1.1), Blender, and land outlines from Natural Earth (public domain).
