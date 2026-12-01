// Type-checked only (tsc -p test), never run: keeps the README's snippets
// compiling against the generated types.
import { NotFoundError, PitchAPI, RateLimitError } from "../src";
import type { AdvancedTeams, LeagueMatches, Match, Shot } from "../src";

export async function examples(): Promise<void> {
  const client = new PitchAPI({ apiKey: "pk_live_..." });

  const day = await client.date.get("2026-08-27");
  for (const m of day.matches) {
    console.log(m.home_team.name, m.score_home, "-", m.score_away, m.away_team.name);
  }

  const match: Match = await client.matches.get("m_4DP2fy");
  const shots = await client.matches.shots(match.id);
  const adv: AdvancedTeams = await client.matches.advanced(match.id);
  const net = await client.matches.advancedNetwork(match.id);
  const live = await client.matches.live(match.id);
  console.log(live.clock?.display, live.score_home, "-", live.score_away, live.stale);
  const first: Shot | undefined = shots.periods?.[0]?.shots[0];
  void adv, net, first;

  const { matches } = await client.date.get("2026-09-01", { status: "upcoming" });
  void matches;
  await client.leagues.matches("l_0bfbkO", { season: "2025/2026", status: "all" });
  await client.matches.heatmaps("m_4DP2fy", { frame: "home_ltr", signal: AbortSignal.timeout(5000) });

  const lineups = await client.matches.lineups("m_4DP2fy");
  if (lineups.home.confirmed) {
    console.log(lineups.home.formation, lineups.home.starters.map((p) => p.name));
  }

  try {
    await client.matches.advanced("m_unprocessed");
  } catch (e) {
    if (e instanceof NotFoundError) console.log(e.code, e.requestId);
    else if (e instanceof RateLimitError) console.log("retry after", e.retryAfter, "s");
    else throw e;
  }
}

// The docs site's snippets (web/src/components/docs/sections/Sdks.tsx).
export async function docsExamples(): Promise<void> {
  const client = new PitchAPI();
  const league = await client.leagues.get("l_0bfbkO");
  const matches: LeagueMatches = await client.leagues.matches(league.id, {
    season: "2025/2026",
    signal: AbortSignal.timeout(5_000),
  });
  void matches;

  const lineups = await client.matches.lineups("m_B8x2K9");
  if (!lineups.home.confirmed) console.log("predicted only:", lineups.home.lineup_type);

  const { matches: upcoming } = await client.date.get("2025-11-16", { status: "upcoming" });
  for (const m of upcoming) console.log(m.time_utc, m.home_team.name, "vs", m.away_team.name);
}
