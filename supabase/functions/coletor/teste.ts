// Teste do coletor sem internet: simula Google Notícias, YouTube, football-data e o banco.
// Rodar: node --experimental-strip-types teste.ts
import assert from "node:assert/strict";
import { liveCheck, parseFeed, cleanGoogleTitle, newsItemsFromFeed, videoEntriesForChannel, isoDuration, run, stableId, espnMatchRow, summaryToDetails, roundPt, espnStandingRows, oldItemIds } from "./index.ts";

const GOOGLE = `<?xml version="1.0"?><rss version="2.0"><channel><title>"Grêmio site:ge.globo.com" - Google Notícias</title>
<item><title>Grêmio confirma escalação para o clássico - ge</title><link>https://news.google.com/rss/articles/ABC?oc=5</link>
<guid>ABC</guid><pubDate>Wed, 25 Nov 2026 21:10:00 GMT</pubDate><description>&lt;a href="x"&gt;Grêmio confirma&lt;/a&gt;</description><source url="https://ge.globo.com">ge</source></item>
<item><title><![CDATA[Técnico do Grêmio fala sobre o Gre-Nal & a torcida - ge]]></title><link>https://news.google.com/rss/articles/DEF</link>
<pubDate>Wed, 25 Nov 2026 19:00:00 GMT</pubDate><source url="https://ge.globo.com">ge</source></item>
</channel></rss>`;

const BING = `<rss><channel><item><title>Grêmio - Inter: o que esperar - análise</title>
<link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;tid=1&amp;url=https%3a%2f%2fwww.band.com.br%2fesportes%2fgremio-1&amp;c=1</link>
<description>Prévia do clássico</description><pubDate>Wed, 25 Nov 2026 20:00:00 GMT</pubDate></item></channel></rss>`;

const SITE_RSS = `<rss><channel><item><title>Inter anuncia reforço</title><link>https://site.com/a</link><pubDate>Wed, 25 Nov 2026 18:00:00 GMT</pubDate></item>
<item><title>Grêmio vence e sobe na tabela</title><link>https://site.com/b</link><description>&lt;p&gt;O tricolor...&lt;/p&gt;</description>
<enclosure url="https://site.com/b.jpg" type="image/jpeg"/><pubDate>Wed, 25 Nov 2026 17:00:00 GMT</pubDate></item></channel></rss>`;

const YT_ATOM = (title2: string) => `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
<title>Canal</title>
<entry><id>yt:video:vid1</id><yt:videoId>vid1</yt:videoId><title>LIVE PRÉ-JOGO GRÊMIO x RIVAL</title>
<link rel="alternate" href="https://www.youtube.com/watch?v=vid1"/><published>2026-11-25T20:00:00+00:00</published>
<media:group><media:title>LIVE</media:title><media:thumbnail url="https://i.ytimg.com/vi/vid1/hqdefault.jpg" width="480" height="360"/>
<media:description>Bora tricolor</media:description><media:community><media:statistics views="1234"/></media:community></media:group></entry>
<entry><yt:videoId>vid2</yt:videoId><title>${title2}</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid2"/>
<published>2026-11-25T15:00:00+00:00</published><media:group><media:description>x</media:description></media:group></entry>
</feed>`;

// ---------- funções puras ----------
const g = parseFeed(GOOGLE);
assert.equal(g.length, 2);
assert.equal(g[0].sourceName, "ge");
assert.equal(cleanGoogleTitle(g[0].title, g[0].sourceName), "Grêmio confirma escalação para o clássico");
assert.equal(cleanGoogleTitle(g[1].title, g[1].sourceName), "Técnico do Grêmio fala sobre o Gre-Nal & a torcida");

const ge = { id: "ge", kind: "site", name: "ge", rank: 1, active: true, domain: "ge.globo.com", feed_url: null, yt_query: null, yt_channel_id: null, yt_subscribers: null, gremio_only: false } as const;
const ni = newsItemsFromFeed(ge as any, g, "google");
assert.equal(ni[0].published_at, "2026-11-25T21:10:00.000Z");
assert.equal(ni[0].summary, null);
assert.match(ni[0].id, /^n_[0-9a-f]{16}$/);

const s = parseFeed(SITE_RSS);
const si = newsItemsFromFeed({ ...ge, feed_url: "https://site.com/rss" } as any, s, "direct");
assert.equal(si.length, 1, "filtra notícias que não são do Grêmio");
assert.equal(si[0].image_url, "https://site.com/b.jpg");
assert.equal(si[0].summary, "O tricolor...");

const y = parseFeed(YT_ATOM("Vídeo sobre o Inter"));
assert.equal(y[0].videoId, "vid1");
assert.equal(y[0].link, "https://www.youtube.com/watch?v=vid1");
assert.equal(y[0].views, 1234);
assert.equal(y[0].image, "https://i.ytimg.com/vi/vid1/hqdefault.jpg");
const generic = { ...ge, id: "c_espn", kind: "canal", gremio_only: false } as any;
assert.equal(videoEntriesForChannel(generic, y).length, 1, "canal genérico: só vídeos que citam o Grêmio");
assert.equal(videoEntriesForChannel({ ...generic, gremio_only: true }, y).length, 2, "canal gremista: todos");
assert.equal(isoDuration("PT1H2M3S"), 3723);
assert.equal(isoDuration("PT45S"), 45);
assert.equal(stableId("a"), stableId("a"));
assert.notEqual(stableId("a"), stableId("b"));

// ---------- jogos (ESPN) ----------
const team = (id: string, name: string) => ({ id, displayName: name, shortDisplayName: name, logos: [{ href: `https://logo/${id}.png` }] });
const ESPN_DONE = { id: "401841320", date: "2026-11-24T00:00Z", seasonType: { name: "2026 Brasileiro Serie A " },
  competitions: [{ venue: { fullName: "Estádio do Morumbi", address: { city: "Sao Paulo" } }, status: { type: { state: "post", name: "STATUS_FULL_TIME", completed: true } },
    competitors: [{ homeAway: "home", team: team("2674", "Santos"), score: { value: 0, displayValue: "0" } }, { homeAway: "away", team: team("6273", "Grêmio"), score: { value: 2, displayValue: "2" } }] }] };
const ESPN_NEXT = { id: "401841334", date: "2026-11-29T21:30Z", seasonType: { name: "2026 Brasileiro Serie A " },
  competitions: [{ venue: { fullName: "Neo Química Arena", address: { city: "Sao Paulo" } }, status: { type: { state: "pre", name: "STATUS_SCHEDULED" } },
    competitors: [{ homeAway: "home", team: team("874", "Corinthians"), score: "0" }, { homeAway: "away", team: team("6273", "Grêmio"), score: "0" }] }] };
const ath = (n: string) => ({ athlete: { displayName: n } });
const ESPN_SUMMARY = {
  header: { competitions: [{ competitors: [{ homeAway: "home", team: { id: "2674", displayName: "Santos" } }, { homeAway: "away", team: { id: "6273", displayName: "Grêmio" } }] }] },
  keyEvents: [
    { type: { text: "Kickoff" }, clock: { displayValue: "" } },
    { type: { text: "Goal" }, clock: { displayValue: "14'" }, team: { id: "6273", displayName: "Grêmio" }, participants: [ath("Amuzu"), ath("Carlos Vinícius")] },
    { type: { text: "Yellow Card" }, clock: { displayValue: "21'" }, team: { id: "6273" }, participants: [ath("Noriega")] },
    { type: { text: "Substitution" }, clock: { displayValue: "56'" }, team: { id: "6273" }, participants: [ath("Braithwaite"), ath("Carlos Vinícius")] },
    { type: { text: "Penalty - Scored" }, clock: { displayValue: "77'" }, team: { id: "6273" }, participants: [ath("Braithwaite")] },
    { type: { text: "Substitution" }, clock: { displayValue: "45'" }, team: { id: "2674" }, participants: [ath("Escobar"), ath("Alencar")] },
  ],
  rosters: [
    { homeAway: "home", team: { id: "2674", displayName: "Santos" }, formation: "4-2-3-1", roster: [
      { jersey: "1", starter: true, athlete: { displayName: "Diogenes" }, position: { abbreviation: "G", name: "Goalkeeper" } },
      { jersey: "5", starter: true, athlete: { displayName: "Alencar" }, position: { abbreviation: "CD-L", name: "Defender" } },
      { jersey: "20", starter: false, athlete: { displayName: "Escobar" }, position: { abbreviation: "SUB", name: "Substitute" } }] },
    { homeAway: "away", team: { id: "6273", displayName: "Grêmio" }, formation: "4-1-4-1", roster: [
      { jersey: "1", starter: true, athlete: { displayName: "Weverton" }, position: { abbreviation: "G", name: "Goalkeeper" } },
      { jersey: "9", starter: true, athlete: { displayName: "Carlos Vinícius" }, position: { abbreviation: "F", name: "Forward" } },
      { jersey: "11", starter: true, athlete: { displayName: "Amuzu" }, position: { abbreviation: "LM", name: "Midfielder" } },
      { jersey: "18", starter: false, athlete: { displayName: "Braithwaite" }, position: { abbreviation: "SUB", name: "Substitute" } }] }],
  gameInfo: { attendance: 0 },
  boxscore: { teams: [
    { homeAway: "home", team: { id: "2674" }, statistics: [{ name: "wonCorners", displayValue: "9" }, { name: "possessionPct", displayValue: "70.9" }, { name: "yellowCards", displayValue: "2" }, { name: "shotPct", displayValue: "0.3" }] },
    { homeAway: "away", team: { id: "6273" }, statistics: [{ name: "wonCorners", displayValue: "2" }, { name: "possessionPct", displayValue: "29.1" }, { name: "totalShots", displayValue: "" }] }] },
};
const done = espnMatchRow(ESPN_DONE as any, "Brasileirão");
assert.equal(done.id, 401841320); assert.equal(done.city, "São Paulo"); assert.equal(done.venue, "Estádio do Morumbi");
assert.equal(done.status, "FINISHED"); assert.equal(done.home_goals, 0); assert.equal(done.away_goals, 2);
const next = espnMatchRow(ESPN_NEXT as any, "Brasileirão");
assert.equal(next.status, "TIMED"); assert.equal(next.home_goals, null, "jogo futuro não tem placar");
assert.equal(roundPt("Semifinals"), "Semifinal"); assert.equal(roundPt("2026 Brasileiro Serie A "), null);
const det = summaryToDetails(ESPN_SUMMARY as any);
assert.deepEqual(det.events.map((e) => [e.min, e.side, e.type, e.player]), [["", null, "inicio", ""],
  ["14'", "away", "gol", "Amuzu"], ["21'", "away", "amarelo", "Noriega"], ["56'", "away", "sub", "Braithwaite"], ["77'", "away", "penalti", "Braithwaite"], ["45'", "home", "sub", "Escobar"]]);
assert.equal(det.events[1].other, "Carlos Vinícius", "assistência");
const gre = det.lineups.away!;
assert.equal(gre.formation, "4-1-4-1"); assert.equal(gre.starters.length, 3); assert.equal(gre.bench[0].in, "56'");
assert.equal(gre.starters[1].out, "56'"); assert.equal(gre.bench[0].goals, 1); assert.equal(gre.starters[2].pos, "MEI");
assert.equal(det.lineups.home!.starters[1].pos, "DEF"); assert.equal(det.attendance, null);
assert.deepEqual(det.stats.home, { wonCorners: 9, possessionPct: 70.9, yellowCards: 2 }, "só as estatísticas usadas");
assert.deepEqual(det.stats.away, { wonCorners: 2, possessionPct: 29.1 }, "valor vazio fica de fora"); assert.equal(det.v, 2);

// ---------- execução completa com internet e banco simulados ----------
const sources = [
  { ...ge },
  { ...ge, id: "bandrs", name: "Band RS", domain: "band.com.br" },
  { ...ge, id: "oficial", name: "Site oficial", domain: "gremio.net", feed_url: "https://site.com/rss" },
  { ...ge, id: "bage", kind: "canal", name: "Bagé TV", domain: null, yt_query: "Bagé TV Grêmio", yt_channel_id: null, gremio_only: true },
  { ...ge, id: "c_espn", kind: "canal", name: "ESPN", domain: null, yt_query: "ESPN Brasil", yt_channel_id: "UCespn", gremio_only: false },
];
const writes: Record<string, any[]> = {}; const patches: any[] = []; const rpcs: string[] = []; const deletes: string[] = [];
const soon = new Date(Date.now() + 18 * 60000).toISOString();
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const u = new URL(url); const ok = (body: any, type = "application/json") =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status: 200, headers: { "content-type": type } });
  if (u.host === "db.test") {
    if (u.pathname.endsWith("/sources") && (init.method ?? "GET") === "GET") return ok(sources);
    if (u.pathname.endsWith("/matches") && (init.method ?? "GET") === "GET") return ok([]);
    if (/\/(standings|br_round|draws)$/.test(u.pathname) && (init.method ?? "GET") === "GET") return ok([]);
    if (u.pathname.endsWith("/items") && (init.method ?? "GET") === "GET") return ok([{ id: "velha", source_id: "ge", kind: "noticia", published_at: "2018-10-07T17:09:02Z" }]);
    if (init.method === "DELETE") { deletes.push(u.pathname + u.search); return new Response(null, { status: 204 }); }
    if (init.method === "PATCH") { patches.push([u.search, JSON.parse(init.body)]); return new Response(null, { status: 204 }); }
    if (u.pathname.includes("/rpc/")) { rpcs.push(u.pathname); return new Response(null, { status: 204 }); }
    if (init.method === "POST") { const t = u.pathname.split("/").pop()!; (writes[t] ??= []).push(...JSON.parse(init.body)); return new Response(null, { status: 201 }); }
  }
  if (u.host === "news.google.com" && u.searchParams.get("q")!.includes("band.com.br")) return new Response("busy", { status: 503 });
  if (u.host === "www.bing.com") { assert.match(u.searchParams.get("q")!, /^Grêmio site:band\.com\.br/); return ok(BING, "text/xml"); }
  if (u.host === "news.google.com") { assert.match(u.searchParams.get("q")!, /^Grêmio site:ge\.globo\.com/); return ok(GOOGLE, "text/xml"); }
  if (u.host === "site.com") return ok(SITE_RSS, "text/xml");
  if (u.pathname === "/youtube/v3/search") return ok({ items: [{ id: { channelId: "UCbage" } }] });
  if (u.host === "www.youtube.com") return ok(YT_ATOM(u.searchParams.get("channel_id") === "UCbage" ? "Resenha do Grêmio" : "Vídeo sobre o Inter"), "text/xml");
  if (u.pathname === "/youtube/v3/videos") {
    const ids = u.searchParams.get("id")!.split(",");
    return ok({ items: ids.map((id) => id === "vid1"
      ? { id, snippet: { liveBroadcastContent: "upcoming" }, liveStreamingDetails: { scheduledStartTime: soon }, statistics: { viewCount: "0" } }
      : { id, snippet: { liveBroadcastContent: "none" }, contentDetails: { duration: "PT12M5S" }, statistics: { viewCount: "41000" } }) });
  }
  if (u.pathname === "/youtube/v3/channels") return ok({ items: [{ id: "UCbage", statistics: { subscriberCount: "300000" } }, { id: "UCespn", statistics: { subscriberCount: "9000000" } }] });
  if (u.host === "site.api.espn.com") {
    if (u.pathname.endsWith("/bra.1/teams/6273/schedule")) return ok({ events: u.searchParams.get("fixture") ? [ESPN_NEXT] : [ESPN_DONE] });
    if (u.pathname.endsWith("/schedule")) return ok({ events: [] });
    if (u.pathname.endsWith("/bra.1/summary")) { assert.equal(u.searchParams.get("event"), "401841320"); return ok(ESPN_SUMMARY); }
  }
  if (u.host === "api.football-data.org") {
    assert.equal(init.headers["X-Auth-Token"], "fd");
    if (u.pathname.endsWith("/competitions/BSA/teams")) return ok({ teams: [{ id: 1, name: "SC Internacional", shortName: "Internacional" }, { id: 7, name: "Grêmio FBPA", shortName: "Grêmio" }] });
    if (u.pathname === "/v4/competitions/BSA/standings") return ok({ standings: [{ type: "HOME", table: [] }, { type: "TOTAL", table: [
      { position: 1, team: { id: 9, name: "Rival FC", shortName: "Rival", crest: "c1" }, playedGames: 37, form: "W,W,D", won: 22, draw: 8, lost: 7, points: 74, goalsFor: 60, goalsAgainst: 30, goalDifference: 30 },
      { position: 2, team: { id: 7, name: "Grêmio FBPA", shortName: "Grêmio", crest: "c2" }, playedGames: 37, form: null, won: 21, draw: 9, lost: 7, points: 72, goalsFor: 55, goalsAgainst: 31, goalDifference: 24 }] }] });
    if (u.pathname === "/v4/teams/1767/matches") return ok({ matches: [
      { id: 98, utcDate: "2026-11-24T00:00:00Z", status: "FINISHED", matchday: 36, referees: [{ name: "Fulano de Tal", type: "REFEREE" }] },
      { id: 99, utcDate: "2026-11-29T21:30:00Z", status: "TIMED", matchday: 37, referees: [] }] });
  }
  throw new Error("URL inesperada no teste: " + url);
};

const rep = await run({ SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "srv", YOUTUBE_API_KEY: "yt", FOOTBALL_DATA_KEY: "fd" }, new Date(), { force: true, pauseMs: 0 });
console.log(JSON.stringify(rep, null, 2));
assert.match(rep.sites.ge, /^2 notícias \(google, \d+ ms\)$/);
assert.match(rep.sites.bandrs, /^1 notícias \(bing/, "Google bloqueado: usa o Bing");
assert.match(rep.sites.oficial, /^1 notícias \(direct/);
const bandNews = writes.items.find((i) => i.source_id === "bandrs");
assert.equal(bandNews.url, "https://www.band.com.br/esportes/gremio-1", "tira o redirecionamento do Bing");
assert.equal(bandNews.title, "Grêmio - Inter: o que esperar - análise", "não corta título do Bing");
assert.equal(rep.canais.bage, "2 vídeos, 1 live(s)");
assert.equal(rep.canais.c_espn, "1 vídeos, 1 live(s)");
assert.equal(rep.jogos, "2 jogos, 1 resumos");
assert.ok(rep.avisos.includes("Tabela oficial: 2 times"), "tabela oficial a cada execução");
const mDone = writes.matches.find((m) => m.id === 401841320);
assert.equal(mDone.round, "Rodada 36"); assert.equal(mDone.referee, "Fulano de Tal");
assert.equal(writes.matches.find((m) => m.id === 401841334).referee, null);
assert.ok(patches.some(([q, p]) => q === "?id=eq.401841320" && p.details.events.length === 6), "grava o resumo do jogo");
assert.deepEqual(deletes.filter((d) => d.includes("matches")), [], "jogos já guardados não somem (só futuros que sumiram da fonte)");
assert.equal(writes.standings.length, 2);
assert.equal(writes.standings[1].is_gremio, true); assert.equal(writes.standings[0].is_gremio, false);
assert.equal(writes.standings[1].goal_diff, 24);
assert.equal(rep.limpeza, "ok (1 apagados)"); assert.ok(deletes.some((d) => d.includes("velha")));
const live = writes.items.find((i) => i.id === "v_vid1" && i.source_id === "bage");
assert.equal(live.kind, "live"); assert.equal(live.live_status, "upcoming"); assert.equal(live.live_starts_at, soon);
const vid = writes.items.find((i) => i.id === "v_vid2");
assert.equal(vid.kind, "video"); assert.equal(vid.duration_s, 725); assert.equal(vid.views, 41000);
assert.ok(patches.some(([q, p]) => q.includes("bage") && p.yt_channel_id === "UCbage"), "grava o id do canal encontrado");
assert.ok(patches.some(([q, p]) => q.includes("c_espn") && p.rank === 1), "ESPN tem mais inscritos: fica em 1º");
assert.equal(writes.matches.find((m) => m.id === 401841334).away_team, "Grêmio");
{
  const st = (name, rank, pts) => ({ team: { id: String(rank), displayName: name }, stats: [{ name: "rank", value: rank }, { name: "points", value: pts }, { name: "gamesPlayed", value: 6 }] });
  const rows = espnStandingRows("Sul-Americana", { children: [{ name: "Group F", standings: { entries: [st("Palestino", 3, 7), st("Grêmio", 1, 11), st("Riestra", 4, 3), st("MC Torque", 2, 8)] } }] });
  assert.deepEqual(rows.map((r) => r.team), ["Grêmio", "MC Torque", "Palestino", "Riestra"]);
  assert.equal(rows[0].grp, "Grupo F"); assert.equal(rows[0].is_gremio, true); assert.equal(rows[0].played, 6);
  assert.equal(espnStandingRows("Gauchão", { children: [{ name: "2026 Campeonato Gaúcho - Group A", standings: { entries: [] } }] }).length, 0);
}
console.log("\nOK: todos os testes do coletor passaram.");

{ // limpeza: guarda as 20 mais recentes de cada fonte e apaga as de mais de 1 ano
  const now = new Date("2026-11-26T12:00:00Z");
  const rows = [
    ...Array.from({ length: 25 }, (_, i) => ({ id: "a" + i, source_id: "a", kind: "noticia", published_at: new Date(now.getTime() - (40 + i) * 86400_000).toISOString() })),
    { id: "velha", source_id: "ge", kind: "noticia", published_at: "2018-10-07T17:09:02Z" },
    { id: "nova", source_id: "ge", kind: "noticia", published_at: "2026-11-26T10:00:00Z" },
  ];
  const ids = oldItemIds(rows, now);
  assert.equal(ids.length, 6); assert.ok(ids.includes("velha") && !ids.includes("a0") && ids.includes("a24") && !ids.includes("nova"));
  console.log("ok limpeza");
}

{ // lances da narração (dados reais de Corinthians 3x1 Grêmio, 29/11/2026), em ordem com gols, cartões e substituições
  const T = (id: string, name: string) => ({ id, displayName: name });
  const COR = T("874", "Corinthians"), GRE = T("6273", "Grêmio");
  const pl = (type: string, team: object | null, period: number, clock: number, disp: string, names: string[] = []) =>
    ({ type: { type, text: type }, team, period: { number: period }, clock: { value: clock, displayValue: disp }, participants: names.map(ath) });
  const c = (seq: number, secs: number, text: string, play: object | null) => ({ sequence: seq, time: { value: secs }, text, play });
  const S = {
    header: { competitions: [{ competitors: [{ homeAway: "home", team: COR }, { homeAway: "away", team: GRE }] }] },
    keyEvents: [
      { type: { text: "Kickoff", type: "kickoff" }, clock: { value: 0, displayValue: "" }, period: { number: 1 }, team: null, participants: null },
      { type: { text: "Goal", type: "goal" }, clock: { value: 503, displayValue: "9'" }, period: { number: 1 }, team: COR, participants: [ath("Yuri Alberto")] },
      { type: { text: "Goal", type: "goal" }, clock: { value: 2700, displayValue: "45'+2'" }, period: { number: 1 }, team: GRE, participants: [ath("Francis Amuzu")] },
      { type: { text: "Halftime", type: "halftime" }, clock: { value: 2700, displayValue: "45'+8'" }, period: { number: 1 }, team: null, participants: null },
      { type: { text: "Start 2nd Half", type: "start-2nd-half" }, clock: { value: 2700, displayValue: "45'" }, period: { number: 2 }, team: null, participants: null },
      { type: { text: "Substitution", type: "substitution" }, clock: { value: 3632, displayValue: "61'" }, period: { number: 2 }, team: GRE, participants: [ath("Filip Krovinovic"), ath("Carlos Vinícius")] },
    ],
    commentary: [
      c(4, 141, "Attempt saved. Breno Bidon (Corinthians) left footed shot from more than 35 yards is saved in the bottom right corner by Weverton (Grêmio). Assisted by Matheuzinho.", pl("shot-on-target", COR, 1, 141, "3'", ["Breno Bidon"])),
      c(5, 217, "Corner, Corinthians. Conceded by Fabián Balbuena.", pl("corner-awarded", COR, 1, 217, "4'")),
      c(9, 503, "Goal! Corinthians 1, Grêmio 0. Yuri Alberto (Corinthians) right footed shot.", pl("goal", COR, 1, 503, "9'", ["Yuri Alberto"])),
      c(17, 1331, "Offside, Corinthians. Matheus Bidu is caught offside.", pl("offside", COR, 1, 1331, "23'", ["André Carrillo"])),
      c(40, 2769, "Attempt saved. Carlos Vinícius (Grêmio) left footed shot from the right side of the box is saved in the bottom left corner by Hugo Souza (Corinthians). Assisted by Marlon with a cross.", pl("shot-on-target", GRE, 1, 2700, "45'+2'", ["Carlos Vinícius"])),
      c(41, 2773, "Goal! Corinthians 3, Grêmio 1. Francis Amuzu (Grêmio) left footed shot.", pl("goal", GRE, 1, 2700, "45'+2'", ["Francis Amuzu"])),
      c(45, 2889, "Attempt missed. Kaio César (Corinthians) right footed shot from the right side of the box misses to the left. Assisted by Yuri Alberto following a fast break.", pl("shot-off-target", COR, 1, 2700, "45'+4'", ["Kaio"])),
      c(48, 3131, "First Half ends, Corinthians 3, Grêmio 1.", pl("halftime", null, 1, 2700, "45'+8'")),
      c(59, 3185, "Delay in match because of an injury Yuri Alberto (Corinthians).", pl("start-delay", COR, 2, 3185, "54'")),
      c(62, 3489, "André Ramalho (Corinthians) hits the right post with a header from the centre of the box. Assisted by Rodrigo Garro with a cross.", pl("shot-hit-woodwork", COR, 2, 3489, "59'", ["André Ramalho"])),
      c(63, 3491, "Attempt blocked. Raniele (Corinthians) right footed shot from the centre of the box is blocked.", pl("shot-blocked", COR, 2, 3491, "59'", ["Raniele"])),
      c(65, 3632, "Substitution, Grêmio. Filip Krovinovic replaces Carlos Vinícius.", pl("substitution", GRE, 2, 3632, "61'", ["Filip Krovinovic", "Carlos Vinícius"])),
      c(85, 5155, "Attempt missed. Caio Paulista (Grêmio) header from the centre of the box misses to the right. Assisted by Marlon with a cross following a set piece situation.", pl("shot-off-target", GRE, 2, 5155, "86'", ["Caio Paulista"])),
      c(80, 2000, "Foul by Breno Bidon (Corinthians).", pl("foul", COR, 1, 56, "1'", ["Breno Bidon"])),
    ],
  };
  const d = summaryToDetails(S as any);
  const row = (e: any) => `${e.min} ${e.type} ${e.side ?? "-"} ${e.player}${e.other ? " | " + e.other : ""}`;
  assert.deepEqual(d.events.map(row), [
    " inicio - ",
    "3' chute_gol home Breno Bidon | chute de esquerda de muito longe · defesa de Weverton · passe de Matheuzinho",
    "4' escanteio home  | cedido por Fabián Balbuena",
    "9' gol home Yuri Alberto",
    "23' impedimento home Matheus Bidu",
    "45'+2' cruzamento away Carlos Vinícius | Marlon cruza para Carlos Vinícius · chute de esquerda pela direita da área · defesa de Hugo Souza",
    "45'+2' gol away Francis Amuzu",
    "45'+4' chute_fora home Kaio César | chute de direita pela direita da área · para fora, pela esquerda · em contra-ataque · passe de Yuri Alberto",
    "45'+8' intervalo - ",
    "45' segundo_tempo - ",
    "54' parada home Yuri Alberto | atendimento médico",
    "59' trave home André Ramalho | cabeceio do meio da área · na trave direita · cruzamento de Rodrigo Garro",
    "59' chute_bloqueado home Raniele | chute de direita do meio da área · bloqueado pela defesa",
    "61' sub away Filip Krovinovic | Carlos Vinícius",
    "86' cruzamento away Caio Paulista | Marlon cruza para Caio Paulista · cabeceio do meio da área · para fora, pela direita · em bola parada",
  ]);
  assert.ok(!("k" in d.events[1]), "a chave de ordem não vai para o banco");
  console.log("ok lances da narração");
}

{ // lives: saiu do ar some do app; acabou vira vídeo; continua no ar atualiza
  assert.equal(liveCheck(undefined), "apagar");
  assert.deepEqual(liveCheck({ id: "x", snippet: { liveBroadcastContent: "none" } }), { kind: "video", live_status: "none" });
  assert.deepEqual(liveCheck({ id: "x", snippet: { liveBroadcastContent: "live" }, liveStreamingDetails: { actualStartTime: "2026-12-03T00:00:00Z" } }),
    { live_status: "live", live_starts_at: "2026-12-03T00:00:00Z" });
  console.log("ok conferência das lives");
}

{ // cota do YouTube: fora da hora cheia, só pede detalhes dos vídeos que ainda não estão no banco
  const prev = (globalThis as any).fetch; const asked: string[] = []; const saved: string[] = [];
  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    const u = new URL(url);
    if (u.host === "db.test" && u.pathname.endsWith("/items") && (init.method ?? "GET") === "GET" && u.searchParams.get("id")?.startsWith("in."))
      return new Response(JSON.stringify([{ id: "v_vid2" }]), { status: 200, headers: { "content-type": "application/json" } });
    if (u.host === "db.test" && u.pathname.endsWith("/items") && init.method === "POST") saved.push(...JSON.parse(init.body).map((i: any) => i.id));
    if (u.pathname === "/youtube/v3/videos") asked.push(...u.searchParams.get("id")!.split(","));
    return prev(url, init);
  };
  const r2 = await run({ SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "srv", YOUTUBE_API_KEY: "yt", FOOTBALL_DATA_KEY: "fd" }, new Date("2026-12-04T12:30:00Z"), { pauseMs: 0 });
  assert.ok(!asked.includes("vid2"), "vídeo já guardado não gasta cota");
  assert.ok(asked.includes("vid1"), "vídeo novo continua sendo consultado");
  assert.ok(!saved.includes("v_vid2"), "vídeo já guardado não é regravado sem detalhes");
  assert.equal(r2.canais.bage, "1 vídeos, 1 live(s), 1 já no banco");
  (globalThis as any).fetch = prev;
  console.log("ok economia da cota do YouTube");
}
