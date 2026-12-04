/**
 * The PitchAPI client and its resource namespaces.
 *
 *     import { PitchAPI } from "pitchapi";
 *     const client = new PitchAPI({ apiKey: "pk_live_..." });
 *     const match = await client.matches.get("m_4DP2fy");
 *
 * Every method returns the `data` object of its endpoint, typed from the
 * OpenAPI spec, so the reference at pitchapi.dev is the field-level reference
 * for the SDK too.
 */

import type { operations } from "./generated/schema";
import { DEFAULT_BASE_URL, Transport, type FetchLike, type Query } from "./transport";

/**
 * The JSON body of an operation's success response, or never when it has none.
 *
 * A create answers 201 and a queued job answers 202, so matching only 200 typed
 * every write as `{}` — and `never extends { data?: infer D }` is true, which
 * would have made `Data` silently `unknown` rather than empty.
 */
type OkBody<Op extends keyof operations> = operations[Op] extends {
  responses: { 200: { content: { "application/json": infer C } } };
}
  ? C
  : operations[Op] extends {
        responses: { 201: { content: { "application/json": infer C } } };
      }
    ? C
    : operations[Op] extends {
          responses: { 202: { content: { "application/json": infer C } } };
        }
      ? C
      : never;

/** The `data` payload of an operation's success response. */
type Data<Op extends keyof operations> = [OkBody<Op>] extends [never]
  ? never
  : OkBody<Op> extends { data?: infer D }
    ? NonNullable<D>
    : never;

export type LeaguesList = Data<"listLeagues">;

/**
 * Which fixtures a match listing returns: `played` (the API's default) only
 * matches that have kicked off, `upcoming` only future fixtures, `all` both.
 */
export type MatchStatus = "played" | "upcoming" | "all";

/**
 * Heatmap orientation. `acting_ltr` (default) gives every team its own
 * attacking frame; `home_ltr` puts both teams on one pitch. The server applies
 * the turn, so there is nothing to mirror client-side.
 */
export type HeatmapFrame = "acting_ltr" | "home_ltr";

/** Per-call options accepted by every method. */
export interface RequestOptions {
  /** Abort the request (and any pending retry) from the caller's side. */
  signal?: AbortSignal;
}

export interface PitchAPIOptions {
  /**
   * A `pk_live_` / `pk_test_` key. Falls back to the `PITCHAPI_API_KEY`
   * environment variable. Keep it server-side, never in browser code.
   */
  apiKey?: string;
  /** Override the API host (testing, proxies). Falls back to `PITCHAPI_BASE_URL`. */
  baseUrl?: string;
  /** Per-attempt timeout in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Replays on 429/5xx and network errors. `0` disables retries. Default 2. */
  maxRetries?: number;
  /** A custom `fetch` implementation. Defaults to the global one. */
  fetch?: FetchLike;
}

function env(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name] || undefined;
}

/** Accept a `Date` (formatted in UTC) or an already-formatted `YYYY-MM-DD`. */
function formatDate(value: string | Date): string {
  return typeof value === "string" ? value : value.toISOString().slice(0, 10);
}

const seg = encodeURIComponent;

abstract class Resource {
  constructor(protected readonly t: Transport) {}

  protected request<T>(path: string, opts: RequestOptions | undefined, query?: Query): Promise<T> {
    return this.t.get<T>(path, query, opts?.signal);
  }
}

/** `/date` — the per-day match index. */
export class DateResource extends Resource {
  /**
   * Every match on a day. `date` is a `YYYY-MM-DD` string or a `Date`, which
   * is read in UTC. An upcoming fixture carries a kickoff `time_utc` and a
   * `status` but no score yet.
   */
  get(date: string | Date, opts?: { status?: MatchStatus } & RequestOptions): Promise<Data<"getMatchesByDate">> {
    return this.request(`/date/${seg(formatDate(date))}`, opts, { status: opts?.status });
  }
}

/** `/matches` and all of its sub-routes. */
export class MatchesResource extends Resource {
  /** Match summary — league, teams, score, referee, stadium. */
  get(matchId: string, opts?: RequestOptions): Promise<Data<"getMatch">> {
    return this.request(`/matches/${seg(matchId)}`, opts);
  }

  /**
   * Live snapshot of a match in progress: clock, score, XIs, events, stats.
   *
   * Poll no faster than every 10 seconds. Outside the live window the stored
   * match comes back with `live: false`; a snapshot that could not be
   * refreshed comes back with `stale: true` rather than throwing. The route
   * allows 60 requests a minute per key and throws `RateLimitError` once it is
   * used up.
   */
  live(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchLive">> {
    return this.request(`/matches/${seg(matchId)}/live`, opts);
  }

  /** Every shot, grouped by period, with pitch coordinates and xG. */
  shots(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchShots">> {
    return this.request(`/matches/${seg(matchId)}/shots`, opts);
  }

  /** A single shot by its opaque ID. */
  shot(matchId: string, shotId: string, opts?: RequestOptions): Promise<Data<"getShot">> {
    return this.request(`/matches/${seg(matchId)}/shots/${seg(shotId)}`, opts);
  }

  /** Match events (goals, cards, subs, ...). */
  events(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchEvents">> {
    return this.request(`/matches/${seg(matchId)}/events`, opts);
  }

  /** Starting lineups and substitutes. Before kickoff the XI may be predicted. */
  lineups(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchLineups">> {
    return this.request(`/matches/${seg(matchId)}/lineups`, opts);
  }

  /** Possession-momentum timeline. */
  momentum(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchMomentum">> {
    return this.request(`/matches/${seg(matchId)}/momentum`, opts);
  }

  /** Team-level match statistics. */
  stats(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchStats">> {
    return this.request(`/matches/${seg(matchId)}/stats`, opts);
  }

  /** Per-player match stat lines. */
  players(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchPlayers">> {
    return this.request(`/matches/${seg(matchId)}/players`, opts);
  }

  /** One player's match stat line. */
  player(matchId: string, playerId: string, opts?: RequestOptions): Promise<Data<"getMatchPlayer">> {
    return this.request(`/matches/${seg(matchId)}/players/${seg(playerId)}`, opts);
  }

  /**
   * Every player's stat line for the first and the second half. Throws
   * `NotFoundError` (code `HALVES_UNAVAILABLE`) for a match without them.
   */
  playersHalves(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchPlayerHalves">> {
    return this.request(`/matches/${seg(matchId)}/players/halves`, opts);
  }

  /** One player's stat line for each half they played. */
  playerHalves(matchId: string, playerId: string, opts?: RequestOptions): Promise<Data<"getMatchPlayerHalf">> {
    return this.request(`/matches/${seg(matchId)}/players/${seg(playerId)}/halves`, opts);
  }

  /** A single player's shots in the match. */
  playerShots(matchId: string, playerId: string, opts?: RequestOptions): Promise<Data<"getMatchPlayerShots">> {
    return this.request(`/matches/${seg(matchId)}/players/${seg(playerId)}/shots`, opts);
  }

  /** Head-to-head history for the two sides. */
  h2h(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchH2H">> {
    return this.request(`/matches/${seg(matchId)}/h2h`, opts);
  }

  /**
   * Team advanced rollups (PPDA, field tilt, xG timeline). Throws
   * `NotFoundError` (code `ANALYTICS_UNAVAILABLE`) for a match not yet rated.
   */
  advanced(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchAdvanced">> {
    return this.request(`/matches/${seg(matchId)}/advanced`, opts);
  }

  /** Pass networks for both sides. */
  advancedNetwork(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchAdvancedNetwork">> {
    return this.request(`/matches/${seg(matchId)}/advanced/network`, opts);
  }

  /** Player-level advanced rollups. */
  advancedPlayers(matchId: string, opts?: RequestOptions): Promise<Data<"getMatchAdvancedPlayers">> {
    return this.request(`/matches/${seg(matchId)}/advanced/players`, opts);
  }

  /** One player's advanced rollup. */
  advancedPlayer(matchId: string, playerId: string, opts?: RequestOptions): Promise<Data<"getMatchAdvancedPlayer">> {
    return this.request(`/matches/${seg(matchId)}/advanced/players/${seg(playerId)}`, opts);
  }

  /**
   * Binned activity for both teams and every player who touched the ball.
   * Cells are sparse `[cell_x, cell_y, actions]` triples on a 16x12 grid.
   */
  heatmaps(matchId: string, opts?: { frame?: HeatmapFrame } & RequestOptions): Promise<Data<"getMatchHeatmaps">> {
    return this.request(`/matches/${seg(matchId)}/heatmaps`, opts, { frame: opts?.frame });
  }
}

/** `/leagues`. */
export class LeaguesResource extends Resource {
  /** All leagues, each with its accepted seasons and coverage. */
  list(opts?: RequestOptions): Promise<LeaguesList> {
    return this.request("/leagues", opts);
  }

  /** League detail. */
  get(leagueId: string, opts?: RequestOptions): Promise<Data<"getLeague">> {
    return this.request(`/leagues/${seg(leagueId)}`, opts);
  }

  /**
   * Matches in a league. `season` is `"2025/2026"` for a fall-spring league
   * and `"2026"` for a calendar-year one; omitted, the latest season with
   * data. The season is resolved before `status` applies, so `upcoming` on a
   * finished season is an empty list.
   */
  matches(
    leagueId: string,
    opts?: { season?: string; status?: MatchStatus } & RequestOptions,
  ): Promise<Data<"getLeagueMatches">> {
    return this.request(`/leagues/${seg(leagueId)}/matches`, opts, {
      season: opts?.season,
      status: opts?.status,
    });
  }
}

/** `/teams`. */
export class TeamsResource extends Resource {
  /** Team profile. */
  get(teamId: string, opts?: RequestOptions): Promise<Data<"getTeam">> {
    return this.request(`/teams/${seg(teamId)}`, opts);
  }
}

/** `/players` — the standalone profile. Per-match stats live under `matches`. */
export class PlayersResource extends Resource {
  /** Player profile. */
  get(playerId: string, opts?: RequestOptions): Promise<Data<"getPlayer">> {
    return this.request(`/players/${seg(playerId)}`, opts);
  }
}


/** `/webhook-endpoints` — outbound webhooks, included in Pro and Data. */
export class WebhooksResource extends Resource {
  /** The events the API emits. */
  eventTypes(opts?: RequestOptions): Promise<Data<"listWebhookEventTypes">> {
    return this.request("/webhook-endpoints/event-types", opts);
  }

  /** Every endpoint on the account, with its health. */
  list(opts?: RequestOptions): Promise<Data<"listWebhookEndpoints">> {
    return this.request("/webhook-endpoints", opts);
  }

  /**
   * Register a URL. The returned `secret` is shown once; store it before the
   * response is discarded, and verify deliveries with it.
   */
  create(
    input: {
      url: string;
      events: ReadonlyArray<
        "match.finished" | "match.lineups" | "match.status" | "export.completed"
      >;
      description?: string;
    },
    opts?: RequestOptions,
  ): Promise<Data<"createWebhookEndpoint">> {
    return this.t.post("/webhook-endpoints", input, undefined, opts?.signal);
  }

  /** One endpoint. */
  get(id: string, opts?: RequestOptions): Promise<Data<"getWebhookEndpoint">> {
    return this.request(`/webhook-endpoints/${seg(id)}`, opts);
  }

  /** Change the URL, events, description or active flag. */
  update(
    id: string,
    input: {
      url?: string;
      description?: string;
      events?: ReadonlyArray<"match.finished" | "match.lineups" | "match.status">;
      active?: boolean;
    },
    opts?: RequestOptions,
  ): Promise<Data<"updateWebhookEndpoint">> {
    return this.t.patch(`/webhook-endpoints/${seg(id)}`, input, undefined, opts?.signal);
  }

  /** Remove the endpoint and its delivery history. */
  delete(id: string, opts?: RequestOptions): Promise<void> {
    return this.t.delete(`/webhook-endpoints/${seg(id)}`, opts?.signal);
  }

  /** Issue a new signing secret. The old one stops verifying at once. */
  rotateSecret(id: string, opts?: RequestOptions): Promise<Data<"rotateWebhookSecret">> {
    return this.t.post(`/webhook-endpoints/${seg(id)}/secret`, {}, undefined, opts?.signal);
  }

  /** The last 50 delivery attempts, with the status code each one got. */
  deliveries(id: string, opts?: RequestOptions): Promise<Data<"listWebhookDeliveries">> {
    return this.request(`/webhook-endpoints/${seg(id)}/deliveries`, opts);
  }

  /** Queue one delivery for another attempt now. */
  redeliver(id: string, deliveryId: string, opts?: RequestOptions): Promise<Data<"redeliverWebhook">> {
    return this.t.post(
      `/webhook-endpoints/${seg(id)}/deliveries/${seg(deliveryId)}/redeliver`,
      {},
      undefined,
      opts?.signal,
    );
  }
}

/** `/exports` — bulk downloads, part of the Data plan. */
export class ExportsResource extends Resource {
  /** The exportable datasets and the columns each one contains. */
  datasets(opts?: RequestOptions): Promise<Data<"listExportDatasets">> {
    return this.request("/exports/datasets", opts);
  }

  /** The twenty most recent jobs. */
  list(opts?: RequestOptions): Promise<Data<"listExports">> {
    return this.request("/exports", opts);
  }

  /**
   * Queue an export. Answers immediately with a queued job; poll `get` until
   * the status is `ready`, then read `download_url` (valid for 15 minutes).
   */
  create(
    input: {
      dataset: string;
      format?: "ndjson" | "parquet";
      mode?: "full" | "incremental";
      /** Required for an incremental job; the start of the change window. */
      since?: string;
      league?: string;
      season?: string;
      from?: string;
      to?: string;
    },
    opts?: RequestOptions,
  ): Promise<Data<"createExport">> {
    return this.t.post("/exports", input, undefined, opts?.signal);
  }

  /** One job, with signed download and manifest URLs once it is ready. */
  get(id: string, opts?: RequestOptions): Promise<Data<"getExport">> {
    return this.request(`/exports/${seg(id)}`, opts);
  }

  /** Remove the job and the stored file. */
  delete(id: string, opts?: RequestOptions): Promise<void> {
    return this.t.delete(`/exports/${seg(id)}`, opts?.signal);
  }

  /** The account's recurring export schedules. */
  schedules(opts?: RequestOptions): Promise<Data<"listExportSchedules">> {
    return this.request("/exports/schedules", opts);
  }

  /**
   * Create a recurring export. Up to five per account; times are UTC.
   * Incremental schedules seed with a full export, then send what changed.
   */
  createSchedule(
    input: {
      dataset: string;
      format?: "ndjson" | "parquet";
      mode?: "full" | "incremental";
      cadence: "hourly" | "daily" | "weekly" | "monthly";
      hour_utc: number;
      /** ISO Monday=1. Required for `weekly`. */
      weekday?: number;
      /** 1–28. Required for `monthly`. */
      day_of_month?: number;
      league?: string;
      season?: string;
      from?: string;
      to?: string;
    },
    opts?: RequestOptions,
  ): Promise<Data<"createExportSchedule">> {
    return this.t.post("/exports/schedules", input, undefined, opts?.signal);
  }

  /** Pause or resume a schedule. Resuming recomputes the next slot. */
  updateSchedule(
    id: string,
    input: { enabled: boolean },
    opts?: RequestOptions,
  ): Promise<Data<"updateExportSchedule">> {
    return this.t.patch(`/exports/schedules/${seg(id)}`, input, undefined, opts?.signal);
  }

  /** Delete a schedule. Jobs it already produced stay until they expire. */
  deleteSchedule(id: string, opts?: RequestOptions): Promise<void> {
    return this.t.delete(`/exports/schedules/${seg(id)}`, opts?.signal);
  }

  /** Queue one job from a schedule now, without moving its next slot. */
  runSchedule(id: string, opts?: RequestOptions): Promise<Data<"runExportSchedule">> {
    return this.t.post(`/exports/schedules/${seg(id)}/run`, {}, undefined, opts?.signal);
  }
}

export class PitchAPI {
  readonly date: DateResource;
  readonly matches: MatchesResource;
  readonly leagues: LeaguesResource;
  readonly teams: TeamsResource;
  readonly players: PlayersResource;
  readonly webhooks: WebhooksResource;
  readonly exports: ExportsResource;

  constructor(options: PitchAPIOptions = {}) {
    const apiKey = options.apiKey ?? env("PITCHAPI_API_KEY");
    if (!apiKey) {
      throw new Error("an API key is required: pass { apiKey } or set the PITCHAPI_API_KEY environment variable");
    }
    const fetchImpl = options.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (!fetchImpl) {
      throw new Error("no global fetch: use Node 18+ or pass { fetch }");
    }

    const transport = new Transport({
      apiKey,
      baseUrl: (options.baseUrl ?? env("PITCHAPI_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
      timeoutMs: options.timeoutMs ?? 30_000,
      maxRetries: options.maxRetries ?? 2,
      // Bound to globalThis: some runtimes throw on an unbound fetch.
      fetch: options.fetch ?? fetchImpl.bind(globalThis),
    });

    this.date = new DateResource(transport);
    this.matches = new MatchesResource(transport);
    this.leagues = new LeaguesResource(transport);
    this.teams = new TeamsResource(transport);
    this.players = new PlayersResource(transport);
    this.webhooks = new WebhooksResource(transport);
    this.exports = new ExportsResource(transport);
  }
}
