# pitchapi — TypeScript SDK

Typed TypeScript/JavaScript client for the [PitchAPI](https://pitchapi.dev)
football-data API. Match results, shots, xG, lineups, momentum, events, player
stats, head-to-head, and advanced analytics derived from the event feed.

- Zero dependencies — built on the platform `fetch` (Node 18+, Bun, Deno, edge runtimes)
- Response types generated from the API's OpenAPI description
- ESM and CommonJS builds, with type declarations for both
- Typed errors mapped from the API's stable `error.code`
- Automatic retries on `429`/`5xx` with `Retry-After` honoured

## Install

```bash
npm install pitchapi
```

## Quick start

```ts
import { PitchAPI } from "pitchapi";

const client = new PitchAPI({ apiKey: "pk_live_..." });

const day = await client.date.get("2026-08-27");
for (const m of day.matches) {
  console.log(m.home_team.name, m.score_home, "-", m.score_away, m.away_team.name);
}

const match = await client.matches.get("m_4DP2fy");
const shots = await client.matches.shots(match.id);
const adv = await client.matches.advanced(match.id);        // team rollups
const net = await client.matches.advancedNetwork(match.id); // pass networks

// One match in progress. Poll no faster than every 10 seconds and read
// `age_seconds` / `stale` instead of retrying a stale snapshot.
const live = await client.matches.live(match.id);
console.log(live.clock?.display, live.score_home, "-", live.score_away, live.stale);
```

A throttled request answers `429` with `Retry-After`; the transport waits
that long before retrying, and `RateLimitError.retryAfter` carries it if the
retries are exhausted. The live route has its own allowance of 60 requests a
minute per key.

The key can also come from the `PITCHAPI_API_KEY` environment variable, in
which case `new PitchAPI()` needs no arguments. Keep the key server-side: never
ship it in browser code.

## Namespaces

| Namespace | Methods |
|---|---|
| `client.date` | `get(date, { status })` — `date` is a `YYYY-MM-DD` string or a `Date` (read in UTC) |
| `client.matches` | `get`, `live`, `shots`, `shot`, `events`, `lineups`, `momentum`, `stats`, `players`, `player`, `playersHalves`, `playerHalves`, `playerShots`, `h2h`, `advanced`, `advancedNetwork`, `advancedPlayers`, `advancedPlayer`, `heatmaps(id, { frame })` |
| `client.leagues` | `list`, `get`, `matches(id, { season, status })` |
| `client.teams` | `get` |
| `client.players` | `get` |
| `client.webhooks` | `eventTypes`, `list`, `create`, `get`, `update`, `delete`, `rotateSecret`, `deliveries`, `redeliver` |
| `client.exports` | `datasets`, `list`, `create`, `get`, `delete`, `schedules`, `createSchedule`, `updateSchedule`, `deleteSchedule`, `runSchedule` |

Webhooks are included in Pro and Data; bulk exports are part of the Data plan.

```ts
// Pro: receive a signed POST when a match finishes.
const endpoint = await client.webhooks.create({
  url: "https://example.com/hook",
  events: ["match.finished"],
});
// `endpoint.secret` is shown once — it is what signs every delivery.

// Data: queue a one-off export and poll it.
const { job } = await client.exports.create({
  dataset: "shots",
  format: "parquet",
  season: "2025/2026",
});
const ready = await client.exports.get(job.id);
console.log(ready.status, ready.download_url, ready.manifest_url);

// Data: keep a warehouse current. The first run seeds, later runs send changes.
const { schedule } = await client.exports.createSchedule({
  dataset: "shots",
  format: "parquet",
  mode: "incremental",
  cadence: "daily",
  hour_utc: 3,
});
console.log(schedule.next_run_at);
```

Every method takes an optional last argument `{ signal }` to abort it. Every
response type is exported by name:

```ts
import type { Match, Shot, AdvancedTeams } from "pitchapi";
```

## Upcoming fixtures

Match listings return played matches by default. Pass `status` to reach
scheduled ones — `"upcoming"` for fixtures that have not kicked off, `"all"`
for both. An upcoming match carries a kickoff `time_utc` and a `status`, but
its scores are `null` until it is played.

```ts
const { matches } = await client.date.get("2026-09-01", { status: "upcoming" });

// The season is resolved first, so asking for upcoming fixtures of a finished
// campaign is an empty list, not next season's.
await client.leagues.matches("l_0bfbkO", { season: "2025/2026", status: "all" });
```

Lineups for a fixture may be a pre-match prediction. `confirmed` is the flag to
branch on.

```ts
const lineups = await client.matches.lineups("m_4DP2fy");
if (lineups.home.confirmed) {
  console.log(lineups.home.formation, lineups.home.starters.map((p) => p.name));
}
```

## Errors

```ts
import { NotFoundError, RateLimitError } from "pitchapi";

try {
  await client.matches.advanced("m_unprocessed");
} catch (e) {
  if (e instanceof NotFoundError) {
    // RESOURCE_NOT_FOUND, ANALYTICS_UNAVAILABLE or HALVES_UNAVAILABLE
    console.log(e.code, e.requestId);
  } else if (e instanceof RateLimitError) {
    console.log("retry after", e.retryAfter, "s");
  } else {
    throw e;
  }
}
```

Every error extends `PitchAPIError` and carries `code`, `status` and
`requestId` where the API supplied them.

## Configuration

```ts
new PitchAPI({
  apiKey: "pk_live_...",
  baseUrl: "https://api.pitchapi.dev", // override for tests / proxies
  timeoutMs: 30_000,                   // per attempt
  maxRetries: 2,                       // 429/5xx + network errors; 0 disables
  fetch: customFetch,                  // defaults to globalThis.fetch
});
```

## License

This client library is released under the MIT License.

The licence covers the SDK source only. Access to the PitchAPI service and the
football data it returns is governed separately by the PitchAPI terms of
service — an MIT-licensed client does not grant any right to the data.
