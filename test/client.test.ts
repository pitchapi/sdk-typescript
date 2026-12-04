import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APIConnectionError,
  AuthError,
  InvalidParameterError,
  NotFoundError,
  PitchAPI,
  PitchAPIError,
  PlanUpgradeRequiredError,
  RateLimitError,
  ServerError,
  VERSION,
} from "../src";

interface Call {
  url: URL;
  headers: Record<string, string>;
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

/** A fake fetch that answers from a queue and records every call. */
function mock(...replies: Reply[]) {
  const calls: Call[] = [];
  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url: new URL(input), headers: { ...(init?.headers as Record<string, string>) } });
    const r = replies.length > 1 ? replies.shift()! : replies[0]!;
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
      status: r.status,
      headers: { "Content-Type": "application/json", ...r.headers },
    });
  };
  return { calls, fetch };
}

function client(m: ReturnType<typeof mock>, maxRetries = 2) {
  const c = new PitchAPI({ apiKey: "pk_test_abc", fetch: m.fetch, maxRetries });
  // No real waiting in tests: retries back off through this.
  (c.matches as unknown as { t: { sleep: () => Promise<void> } }).t.sleep = async () => {};
  return c;
}

const err = (code: string, status: number, headers?: Record<string, string>): Reply => ({
  status,
  body: { error: { code, message: code.toLowerCase() } },
  ...(headers ? { headers } : {}),
});

const MATCH = {
  id: "m_4DP2fy",
  league: { id: "l_0bfbkO", name: "Premier League", image_url: null },
  home_team: { id: "t_9aB2xQ", name: "Arsenal", image_url: null },
  away_team: { id: "t_7cD3yR", name: "Chelsea", image_url: null },
  score_home: 2,
  score_away: 1,
  has_playoff: false,
};

describe("envelope and headers", () => {
  it("unwraps data and sends the key", async () => {
    const m = mock({ status: 200, body: { data: MATCH } });
    const match = await client(m).matches.get("m_4DP2fy");
    expect(match.home_team.name).toBe("Arsenal");
    expect(m.calls[0]!.url.href).toBe("https://api.pitchapi.dev/v1/matches/m_4DP2fy");
    expect(m.calls[0]!.headers["X-API-KEY"]).toBe("pk_test_abc");
    expect(m.calls[0]!.headers["User-Agent"]).toBe(`pitchapi-js/${VERSION}`);
  });

  it("returns the players list as an array", async () => {
    const m = mock({ status: 200, body: { data: [{ player: { id: "p_000001", name: "A" } }] } });
    const players = await client(m).matches.players("m_4DP2fy");
    expect(Array.isArray(players)).toBe(true);
  });

  it("reads the leagues list from its envelope", async () => {
    const m = mock({ status: 200, body: { data: { leagues: [{ id: "l_0bfbkO", name: "PL" }] } } });
    const list = await client(m).leagues.list();
    expect(list.leagues[0]!.id).toBe("l_0bfbkO");
  });

  it("rejects a 2xx without the envelope", async () => {
    const m = mock({ status: 200, body: { nope: 1 } });
    await expect(client(m).matches.get("m_4DP2fy")).rejects.toBeInstanceOf(PitchAPIError);
  });

  it("strips a trailing slash from the base URL", async () => {
    const m = mock({ status: 200, body: { data: MATCH } });
    await new PitchAPI({ apiKey: "k", baseUrl: "http://localhost:8080/", fetch: m.fetch }).matches.get("m_1");
    expect(m.calls[0]!.url.href).toBe("http://localhost:8080/v1/matches/m_1");
  });
});

describe("query parameters", () => {
  it("forwards date status", async () => {
    const m = mock({ status: 200, body: { data: { date: "2026-08-27", matches: [] } } });
    await client(m).date.get("2026-08-27", { status: "upcoming" });
    expect(m.calls[0]!.url.pathname).toBe("/v1/date/2026-08-27");
    expect(m.calls[0]!.url.searchParams.get("status")).toBe("upcoming");
  });

  it("omits status entirely when unset", async () => {
    const m = mock({ status: 200, body: { data: { date: "2026-08-27", matches: [] } } });
    await client(m).date.get("2026-08-27");
    expect(m.calls[0]!.url.search).toBe("");
  });

  it("accepts a Date, read in UTC", async () => {
    const m = mock({ status: 200, body: { data: { date: "2026-08-27", matches: [] } } });
    await client(m).date.get(new Date(Date.UTC(2026, 7, 27, 23, 30)));
    expect(m.calls[0]!.url.pathname).toBe("/v1/date/2026-08-27");
  });

  it("forwards season and status together, and status alone", async () => {
    const m = mock({ status: 200, body: { data: { matches: [] } } });
    const c = client(m);
    await c.leagues.matches("l_0bfbkO", { season: "2025/2026", status: "all" });
    await c.leagues.matches("l_0bfbkO", { status: "upcoming" });
    expect(m.calls[0]!.url.searchParams.get("season")).toBe("2025/2026");
    expect(m.calls[0]!.url.searchParams.get("status")).toBe("all");
    expect(m.calls[1]!.url.searchParams.has("season")).toBe(false);
  });

  it("forwards the heatmap frame, and omits it when unset", async () => {
    const m = mock({ status: 200, body: { data: {} } });
    const c = client(m);
    await c.matches.heatmaps("m_4DP2fy", { frame: "home_ltr" });
    await c.matches.heatmaps("m_4DP2fy");
    expect(m.calls[0]!.url.pathname).toBe("/v1/matches/m_4DP2fy/heatmaps");
    expect(m.calls[0]!.url.searchParams.get("frame")).toBe("home_ltr");
    expect(m.calls[1]!.url.search).toBe("");
  });

  it("routes halves", async () => {
    const m = mock({ status: 200, body: { data: {} } });
    const c = client(m);
    await c.matches.playersHalves("m_4DP2fy");
    await c.matches.playerHalves("m_4DP2fy", "p_000001");
    expect(m.calls.map((x) => x.url.pathname)).toEqual([
      "/v1/matches/m_4DP2fy/players/halves",
      "/v1/matches/m_4DP2fy/players/p_000001/halves",
    ]);
  });
});

describe("errors", () => {
  it.each([
    ["RESOURCE_NOT_FOUND", 404, NotFoundError],
    ["ANALYTICS_UNAVAILABLE", 404, NotFoundError],
    ["HALVES_UNAVAILABLE", 404, NotFoundError],
    ["PLAN_UPGRADE_REQUIRED", 403, PlanUpgradeRequiredError],
    ["UNAUTHORIZED", 401, AuthError],
    ["INVALID_PARAMETER", 400, InvalidParameterError],
  ] as const)("%s maps to its class", async (code, status, Cls) => {
    const m = mock(err(code, status));
    const e = await client(m).matches.advanced("m_4DP2fy").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(Cls);
    expect(e).toBeInstanceOf(PitchAPIError);
    expect((e as PitchAPIError).code).toBe(code);
    expect((e as PitchAPIError).status).toBe(status);
  });

  it("falls back to status for an unknown code", async () => {
    const m = mock(err("SOMETHING_NEW", 404));
    await expect(client(m).matches.get("m_1")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("surfaces the request id", async () => {
    const m = mock(err("RESOURCE_NOT_FOUND", 404, { "X-Request-ID": "req-123" }));
    const e = (await client(m).matches.get("m_1").catch((x: unknown) => x)) as PitchAPIError;
    expect(e.requestId).toBe("req-123");
  });
});

describe("retries", () => {
  it("retries a 429 then succeeds", async () => {
    const m = mock(err("RATE_LIMIT_EXCEEDED", 429, { "Retry-After": "1" }), { status: 200, body: { data: MATCH } });
    const match = await client(m).matches.get("m_4DP2fy");
    expect(match.id).toBe("m_4DP2fy");
    expect(m.calls).toHaveLength(2);
  });

  it("exhausts retries on 429 and reports Retry-After", async () => {
    const m = mock(err("RATE_LIMIT_EXCEEDED", 429, { "Retry-After": "7" }));
    const e = (await client(m).matches.get("m_1").catch((x: unknown) => x)) as RateLimitError;
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.retryAfter).toBe(7);
    expect(m.calls).toHaveLength(3);
  });

  it("retries 5xx and gives up with ServerError", async () => {
    const m = mock({ status: 503 });
    await expect(client(m).matches.get("m_1")).rejects.toBeInstanceOf(ServerError);
    expect(m.calls).toHaveLength(3);
  });

  it("does not retry a 404", async () => {
    const m = mock(err("RESOURCE_NOT_FOUND", 404));
    await expect(client(m).matches.get("m_1")).rejects.toBeInstanceOf(NotFoundError);
    expect(m.calls).toHaveLength(1);
  });

  it("wraps a network failure after retrying", async () => {
    const m = mock(new TypeError("fetch failed"));
    await expect(client(m, 1).matches.get("m_1")).rejects.toBeInstanceOf(APIConnectionError);
    expect(m.calls).toHaveLength(2);
  });
});

describe("construction", () => {
  it("requires a key", () => {
    const saved = process.env.PITCHAPI_API_KEY;
    delete process.env.PITCHAPI_API_KEY;
    try {
      expect(() => new PitchAPI()).toThrow(/API key is required/);
    } finally {
      if (saved !== undefined) process.env.PITCHAPI_API_KEY = saved;
    }
  });

  it("reads the key from PITCHAPI_API_KEY", async () => {
    process.env.PITCHAPI_API_KEY = "pk_test_env";
    try {
      const m = mock({ status: 200, body: { data: MATCH } });
      await new PitchAPI({ fetch: m.fetch }).matches.get("m_1");
      expect(m.calls[0]!.headers["X-API-KEY"]).toBe("pk_test_env");
    } finally {
      delete process.env.PITCHAPI_API_KEY;
    }
  });

  it("VERSION agrees with package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});

describe("webhooks and exports", () => {
  /** Records the method and body as well as the URL, which mock() does not. */
  function mockWrite(...replies: Reply[]) {
    const calls: Array<{ url: URL; method: string; body: string | undefined }> = [];
    const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
      calls.push({
        url: new URL(input),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      const r = replies.length > 1 ? replies.shift()! : replies[0]!;
      if (r instanceof Error) throw r;
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), {
        status: r.status,
        headers: { "Content-Type": "application/json" },
      });
    };
    const c = new PitchAPI({ apiKey: "pk_test_abc", fetch, maxRetries: 2 });
    (c.matches as unknown as { t: { sleep: () => Promise<void> } }).t.sleep = async () => {};
    return { calls, client: c };
  }

  it("creates a webhook endpoint with a POST body", async () => {
    const m = mockWrite({
      status: 201,
      body: { data: { id: "wh_R2mQ7d", secret: "whsec_x", events: ["match.finished"] } },
    });

    const created = await m.client.webhooks.create({
      url: "https://example.com/hook",
      events: ["match.finished"],
    });

    expect(created.secret).toBe("whsec_x");
    expect(m.calls[0]!.method).toBe("POST");
    expect(JSON.parse(m.calls[0]!.body!)).toMatchObject({
      url: "https://example.com/hook",
      events: ["match.finished"],
    });
  });

  it("patches an endpoint", async () => {
    const m = mockWrite({ status: 200, body: { data: { id: "wh_R2mQ7d", active: false } } });
    await m.client.webhooks.update("wh_R2mQ7d", { active: false });
    expect(m.calls[0]!.method).toBe("PATCH");
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ active: false });
  });

  it("accepts a 204 from delete", async () => {
    const m = mockWrite({ status: 204 });
    await expect(m.client.exports.delete("ex_T4nV8s")).resolves.toBeUndefined();
    expect(m.calls[0]!.method).toBe("DELETE");
  });

  it("does not replay a POST after a server error", async () => {
    // Creating an endpoint twice is two endpoints, so a 500 is surfaced
    // rather than retried.
    const m = mockWrite(err("INTERNAL_SERVER_ERROR", 500));
    await expect(
      m.client.webhooks.create({ url: "https://example.com/hook", events: ["match.finished"] }),
    ).rejects.toBeInstanceOf(ServerError);
    expect(m.calls).toHaveLength(1);
  });

  it("does replay a POST on 429", async () => {
    const m = mockWrite(err("RATE_LIMITED", 429), {
      status: 201,
      body: { data: { id: "wh_R2mQ7d", secret: "whsec_x" } },
    });
    const created = await m.client.webhooks.create({
      url: "https://example.com/hook",
      events: ["match.finished"],
    });
    expect(created.id).toBe("wh_R2mQ7d");
    expect(m.calls).toHaveLength(2);
  });

  it("queues an export and reads its download URL", async () => {
    const m = mockWrite(
      { status: 202, body: { data: { job: { id: "ex_T4nV8s", status: "queued" } } } },
      { status: 200, body: { data: { id: "ex_T4nV8s", status: "ready", download_url: "https://r2/x" } } },
    );

    const queued = await m.client.exports.create({ dataset: "shots", format: "parquet" });
    expect(queued.job.status).toBe("queued");
    expect(JSON.parse(m.calls[0]!.body!)).toEqual({ dataset: "shots", format: "parquet" });

    const ready = await m.client.exports.get("ex_T4nV8s");
    expect(ready.download_url).toBe("https://r2/x");
  });

  it("creates, lists, pauses, runs and deletes a scheduled export", async () => {
    const m = mockWrite(
      {
        status: 201,
        body: {
          data: {
            schedule: {
              id: "es_T4nV8s",
              dataset: "shots",
              format: "parquet",
              mode: "incremental",
              cadence: "daily",
              hour_utc: 3,
              enabled: true,
              next_run_at: "2026-12-05T03:00:00Z",
            },
          },
        },
      },
      { status: 200, body: { data: { schedules: [] } } },
      { status: 200, body: { data: { schedule: { id: "es_T4nV8s", enabled: false } } } },
      { status: 202, body: { data: { job: { id: "ex_Q1pR6z", status: "queued" } } } },
      { status: 204 },
    );

    const created = await m.client.exports.createSchedule({
      dataset: "shots",
      format: "parquet",
      cadence: "daily",
      hour_utc: 3,
      mode: "incremental",
    });
    expect(created.schedule.id).toBe("es_T4nV8s");
    expect(JSON.parse(m.calls[0]!.body!)).toMatchObject({ cadence: "daily", hour_utc: 3 });

    await m.client.exports.schedules();
    await m.client.exports.updateSchedule("es_T4nV8s", { enabled: false });
    expect(JSON.parse(m.calls[2]!.body!)).toEqual({ enabled: false });
    expect(m.calls[2]!.method).toBe("PATCH");

    const run = await m.client.exports.runSchedule("es_T4nV8s");
    expect(run.job.status).toBe("queued");
    expect(m.calls[3]!.url.pathname).toBe("/v1/exports/schedules/es_T4nV8s/run");

    await expect(m.client.exports.deleteSchedule("es_T4nV8s")).resolves.toBeUndefined();
    expect(m.calls[4]!.method).toBe("DELETE");
  });
});
