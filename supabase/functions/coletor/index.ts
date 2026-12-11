// =====================================================================
// App Grêmio · COLETOR (Supabase Edge Function, TypeScript/Deno)
//
// O que faz a cada execução (o agendamento chama a cada 10 minutos):
//   1. Sites  -> busca as notícias sobre o Grêmio de cada site (Google Notícias filtrado
//               pelo domínio do site, ou o RSS próprio do site se cadastrado em feed_url).
//   2. Canais -> lê os vídeos novos de cada canal pelo feed do YouTube, e pela API do
//               YouTube descobre quais são lives agendadas/ao vivo, horário, views e duração.
//               Para economizar cota, só pede detalhes dos vídeos novos (os já guardados são
//               atualizados 1 vez por hora; as lives são conferidas à parte).
//               1 vez por dia atualiza os inscritos e reordena o ranking dos canais.
//   3. Jogos  -> 1 vez por hora: jogos da temporada e resumo de cada jogo (ESPN), rodada e árbitro
//               (football-data.org). A cada execução: tabela oficial do Brasileirão (football-data) e
//               tabela AO VIVO (oficial + placares dos jogos do dia na ESPN), ver seção 5b.
//   4. Limpeza-> 1 vez por hora apaga o que tem mais de 30 dias (guardando as 20 mais recentes de cada fonte).
//
// Segredos necessários (Supabase > Edge Functions > Secrets):
//   COLETOR_SECRET     senha que o agendamento envia (invente uma, ex.: 40 letras aleatórias)
//   YOUTUBE_API_KEY    chave da YouTube Data API v3 (Google Cloud, grátis)
//   FOOTBALL_DATA_KEY  chave do football-data.org (grátis)
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY o Supabase já fornece sozinho.
//
// Sem dependências externas: funciona colando este arquivo no editor do Supabase.
// =====================================================================

// ---------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------
export type Source = {
  id: string; kind: "site" | "canal"; name: string; rank: number; active: boolean;
  domain: string | null; feed_url: string | null;
  yt_query: string | null; yt_channel_id: string | null; yt_subscribers: number | null;
  gremio_only: boolean; custom?: boolean; last_run_at?: string | null;
};
export type Item = {
  id: string; source_id: string; kind: "noticia" | "video" | "live";
  title: string; url: string; image_url: string | null; summary: string | null;
  published_at: string; yt_video_id?: string | null; views?: number | null;
  duration_s?: number | null; live_status?: "upcoming" | "live" | "none" | null;
  live_starts_at?: string | null; updated_at?: string;
};
export type FeedEntry = {
  title: string; link: string; published: string | null; summary: string | null;
  image: string | null; videoId: string | null; views: number | null; sourceName: string | null;
};

// ---------------------------------------------------------------------
// Funções puras (testáveis sem internet)
// ---------------------------------------------------------------------
export const GREMIO_RE = /gr[eê]mio|tricolor ga[uú]cho|imortal tricolor|arena do gr[eê]mio/i;

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}
export function stripHtml(s: string): string {
  // feeds costumam mandar o HTML "escapado" (&lt;p&gt;): decodifica, remove tags, decodifica de novo
  const noTags = (x: string) => x.replace(/<[^>]*>/g, " ");
  return decodeEntities(noTags(decodeEntities(noTags(s)))).replace(/\s+/g, " ").trim();
}
function inner(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i");
  const m = block.match(re);
  if (!m) return null;
  let v = m[1].trim();
  const cdata = v.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) v = cdata[1];
  return v;
}
function attr(block: string, tag: string, name: string): string | null {
  const re = new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`, "i");
  const m = block.match(re);
  return m ? decodeEntities(m[1]) : null;
}

/** Lê RSS 2.0 (sites, Google Notícias) e Atom (YouTube). */
export function parseFeed(xml: string): FeedEntry[] {
  const isAtom = /<entry[\s>]/i.test(xml) && !/<item[\s>]/i.test(xml);
  const blocks = xml.split(isAtom ? /<entry[\s>]/i : /<item[\s>]/i).slice(1)
    .map((b) => b.split(isAtom ? /<\/entry>/i : /<\/item>/i)[0]);
  return blocks.map((b) => {
    const rawTitle = inner(b, "title");
    const desc = inner(b, "description") ?? inner(b, "media:description") ?? inner(b, "summary") ?? inner(b, "content:encoded");
    let link = isAtom ? (attr(b, "link", "href") ?? "") : (inner(b, "link") ?? attr(b, "link", "href") ?? "");
    link = decodeEntities(link.trim());
    const image =
      attr(b, "media:thumbnail", "url") ?? attr(b, "media:content", "url") ??
      attr(b, "enclosure", "url") ?? (desc ? (desc.match(/<img[^>]+src="([^"]+)"/i)?.[1] ?? null) : null);
    const views = attr(b, "media:statistics", "views");
    return {
      title: rawTitle ? stripHtml(rawTitle) : "",
      link,
      published: inner(b, "pubDate") ?? inner(b, "published") ?? inner(b, "updated") ?? inner(b, "dc:date"),
      summary: desc ? stripHtml(desc).slice(0, 400) || null : null,
      image: image ? decodeEntities(image) : null,
      videoId: inner(b, "yt:videoId"),
      views: views ? Number(views) : null,
      sourceName: inner(b, "source") ? stripHtml(inner(b, "source")!) : null,
    };
  }).filter((e) => e.title && e.link);
}

/** Google Notícias termina o título com " - Nome do Site": tiramos isso. */
export function cleanGoogleTitle(title: string, sourceName: string | null): string {
  if (sourceName && title.endsWith(" - " + sourceName)) return title.slice(0, -(sourceName.length + 3)).trim();
  return title.replace(/\s+-\s+[^-]{2,60}$/, "").trim();
}

export function googleNewsUrl(domain: string): string {
  const q = `Grêmio site:${domain} when:7d`;
  return `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
}

/** Id estável e curto a partir de um texto (FNV-1a 64 bits em hexadecimal). */
export function stableId(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (const ch of new TextEncoder().encode(s)) { h ^= BigInt(ch); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, "0");
}

export function toIso(d: string | null): string {
  const t = d ? Date.parse(d) : NaN;
  return Number.isNaN(t) ? new Date().toISOString() : new Date(t).toISOString();
}

/** Duração ISO 8601 do YouTube (PT1H2M3S) em segundos. */
export function isoDuration(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  const [, d, h, mi, se] = m.map((x) => (x ? Number(x) : 0));
  return d * 86400 + h * 3600 + mi * 60 + se;
}

export type NewsMode = "google" | "bing" | "direct";

export function bingNewsUrl(domain: string): string {
  return `https://www.bing.com/news/search?q=${encodeURIComponent(`Grêmio site:${domain}`)}&format=rss&setlang=pt-BR&cc=BR`;
}

/** O Bing manda um link de redirecionamento com o endereço real no parâmetro "url". */
export function unwrapLink(link: string): string {
  try {
    const u = new URL(link);
    if (/(^|\.)bing\.com$/.test(u.hostname) && u.searchParams.get("url")) return u.searchParams.get("url")!;
  } catch { /* link inválido: mantém */ }
  return link;
}

export function newsItemsFromFeed(src: Source, entries: FeedEntry[], mode: NewsMode, max = 15): Item[] {
  const now = new Date().toISOString();
  const searched = mode !== "direct"; // buscas já filtram por "Grêmio"
  return entries
    .filter((e) => searched || GREMIO_RE.test(e.title + " " + (e.summary ?? "")))
    .slice(0, max)
    .map((e) => {
      const title = mode === "google" ? cleanGoogleTitle(e.title, e.sourceName) : e.title;
      return {
        // buscas usam o título no id: a mesma notícia vinda do Google ou do Bing não duplica
        id: "n_" + stableId(src.id + "|" + (searched ? title.toLowerCase() : e.link)),
        source_id: src.id, kind: "noticia" as const,
        title, url: unwrapLink(e.link), image_url: e.image,
        summary: mode === "google" ? null : e.summary, // o resumo do Google Notícias só repete o título
        published_at: toIso(e.published), updated_at: now,
      };
    })
    // o banco recusa o mesmo id duas vezes no mesmo envio
    .filter((it, i, arr) => arr.findIndex((x) => x.id === it.id) === i);
}

export function videoEntriesForChannel(src: Source, entries: FeedEntry[]): FeedEntry[] {
  return entries.filter((e) => e.videoId && (src.gremio_only || GREMIO_RE.test(e.title + " " + (e.summary ?? ""))));
}

type YtVideo = {
  id: string;
  snippet?: { liveBroadcastContent?: string; publishedAt?: string; thumbnails?: Record<string, { url: string }> };
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string };
  liveStreamingDetails?: { scheduledStartTime?: string; actualStartTime?: string; actualEndTime?: string };
};
export function videoItem(src: Source, e: FeedEntry, yt: YtVideo | undefined): Item {
  const lbc = yt?.snippet?.liveBroadcastContent; // 'upcoming' | 'live' | 'none'
  const live = lbc === "upcoming" || lbc === "live";
  const thumbs = yt?.snippet?.thumbnails;
  return {
    id: "v_" + e.videoId, source_id: src.id, kind: live ? "live" : "video",
    title: e.title, url: `https://www.youtube.com/watch?v=${e.videoId}`,
    image_url: thumbs?.high?.url ?? thumbs?.medium?.url ?? e.image,
    summary: e.summary, published_at: toIso(e.published),
    yt_video_id: e.videoId,
    views: yt?.statistics?.viewCount ? Number(yt.statistics.viewCount) : e.views,
    duration_s: live ? null : isoDuration(yt?.contentDetails?.duration),
    live_status: (lbc as Item["live_status"]) ?? null,
    live_starts_at: yt?.liveStreamingDetails?.actualStartTime ?? yt?.liveStreamingDetails?.scheduledStartTime ?? null,
    updated_at: new Date().toISOString(),
  };
}

/** O que fazer com uma live já gravada, conforme a resposta do YouTube agora:
 *  "apagar" (saiu do ar, ficou privada ou foi apagada), "virou_video" (a live acabou) ou os dados novos. */
export function liveCheck(yt: YtVideo | undefined): "apagar" | Record<string, unknown> {
  if (!yt) return "apagar";
  const lbc = yt.snippet?.liveBroadcastContent;
  if (lbc === "live" || lbc === "upcoming") return { live_status: lbc, live_starts_at: yt.liveStreamingDetails?.actualStartTime ?? yt.liveStreamingDetails?.scheduledStartTime ?? null };
  return { kind: "video", live_status: "none" };
}

// ---------------------------------------------------------------------
// Acesso à internet e ao banco
// ---------------------------------------------------------------------
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function getText(url: string, ms = 10000): Promise<string> {
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).host}`);
  return await r.text();
}
async function getJson<T>(url: string, headers: Record<string, string> = {}, ms = 15000): Promise<T> {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${new URL(url).host}: ${(await r.text()).slice(0, 200)}`);
  return await r.json() as T;
}

function db(env: Env) {
  const base = env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1";
  const h = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "content-type": "application/json" };
  async function call(path: string, init: RequestInit) {
    const r = await fetch(base + path, { ...init, headers: { ...h, ...(init.headers as Record<string, string> ?? {}) } });
    if (!r.ok) throw new Error(`Banco: ${r.status} ${(await r.text()).slice(0, 300)}`);
    const text = await r.text(); // com "return=minimal" o banco responde sem corpo
    return text ? JSON.parse(text) : null;
  }
  return {
    sources: () => call("/sources?active=eq.true&order=kind,rank", { method: "GET" }) as Promise<Source[]>,
    upsert: (table: string, rows: unknown[], onConflict = "id") => rows.length
      ? call(`/${table}?on_conflict=${onConflict}`, { method: "POST", body: JSON.stringify(rows), headers: { prefer: "resolution=merge-duplicates,return=minimal" } })
      : Promise.resolve(null),
    patchSource: (id: string, patch: Partial<Source> & Record<string, unknown>) =>
      call(`/sources?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch), headers: { prefer: "return=minimal" } }),
    rpc: (fn: string) => call(`/rpc/${fn}`, { method: "POST", body: "{}" }),
    select: <T>(table: string, query: string) => call(`/${table}?${query}`, { method: "GET" }) as Promise<T[]>,
    patch: (table: string, filter: string, patch: Record<string, unknown>) =>
      call(`/${table}?${filter}`, { method: "PATCH", body: JSON.stringify(patch), headers: { prefer: "return=minimal" } }),
    del: (table: string, filter: string) => call(`/${table}?${filter}`, { method: "DELETE", headers: { prefer: "return=minimal" } }),
    /** Insere e ignora o que já existe (mesma chave). */
    insertIgnore: (table: string, rows: unknown[], onConflict = "key") => rows.length
      ? call(`/${table}?on_conflict=${onConflict}`, { method: "POST", body: JSON.stringify(rows), headers: { prefer: "resolution=ignore-duplicates,return=minimal" } })
      : Promise.resolve(null),
    /** Atualiza e devolve só as linhas que este pedido conseguiu alterar. */
    claim: <T>(table: string, filter: string, patch: Record<string, unknown>) =>
      call(`/${table}?${filter}`, { method: "PATCH", body: JSON.stringify(patch), headers: { prefer: "return=representation" } }) as Promise<T[]>,
  };
}

type Env = {
  SUPABASE_URL: string; SUPABASE_SERVICE_ROLE_KEY: string; COLETOR_SECRET?: string;
  YOUTUBE_API_KEY?: string; FOOTBALL_DATA_KEY?: string; GREMIO_FD_TEAM_ID?: string;
  VAPID_PRIVATE_JWK?: string; // chave das notificações (Web Push), em formato JWK
};
/** O que foi coletado nesta execução e quais itens são novos (para os avisos). */
type Acc = { items: Item[]; fresh: Set<string> };
/** Itens que entraram no banco nesta execução (collected_at só é preenchido na primeira gravação). */
async function freshSince(env: Env, since: string): Promise<Set<string>> {
  const rows = await db(env).select<{ id: string }>("items", `select=id&collected_at=gte.${since}&limit=2000`);
  return new Set(rows.map((x) => x.id));
}
type Report = { sites: Record<string, string>; canais: Record<string, string>; jogos: string; limpeza: string; avisos: string[] };

// ---------- 1. Sites ----------
// Um site por vez, com pausa: o Google Notícias bloqueia (HTTP 503) muitos pedidos simultâneos.
// Se o Google falhar, tenta o Bing Notícias.
export async function fetchNews(s: Source): Promise<{ items: Item[]; via: NewsMode }> {
  if (s.feed_url) return { items: newsItemsFromFeed(s, parseFeed(await getText(s.feed_url)), "direct"), via: "direct" };
  try {
    return { items: newsItemsFromFeed(s, parseFeed(await getText(googleNewsUrl(s.domain!))), "google"), via: "google" };
  } catch (e) {
    try { return { items: newsItemsFromFeed(s, parseFeed(await getText(bingNewsUrl(s.domain!))), "bing"), via: "bing" }; }
    catch (e2) { throw new Error(`${(e as Error).message}; Bing: ${(e2 as Error).message}`); }
  }
}

/** Sites extras (achados pela busca do app) são coletados em rodízio, alguns por vez, para a coleta não ficar lenta. */
export function sitesThisRun(sources: Source[], extras = 6): Source[] {
  const sites = sources.filter((s) => s.kind === "site");
  const custom = sites.filter((s) => s.custom).sort((a, b) => (a.last_run_at ?? "").localeCompare(b.last_run_at ?? "")).slice(0, extras);
  return [...sites.filter((s) => !s.custom), ...custom];
}
async function collectSites(env: Env, sources: Source[], rep: Report, pauseMs = 1200, acc?: Acc, budgetMs = 95_000) {
  const D = db(env);
  // os que estão há mais tempo sem coleta vão primeiro; se o tempo acabar, o resto fica para a próxima vez
  const sites = sitesThisRun(sources).sort((a, b) => (a.last_run_at ?? "").localeCompare(b.last_run_at ?? ""));
  const deadline = Date.now() + budgetMs;
  let next = 0;
  // 3 sites ao mesmo tempo (com pausa entre pedidos de cada fila), para caber no tempo máximo da função
  const lane = async (k: number) => {
    if (k > 0) await sleep(pauseMs * k / 3);
    while (next < sites.length) {
      const s = sites[next++];
      if (Date.now() > deadline) { rep.sites[s.id] = "fica para a próxima (tempo)"; continue; }
      const ts = Date.now();
      try {
        const { items, via } = await fetchNews(s);
        if (acc) acc.items.push(...items);
        await D.upsert("items", items);
        await D.patchSource(s.id, { last_run_at: new Date().toISOString(), last_error: null });
        rep.sites[s.id] = `${items.length} notícias (${via}, ${Date.now() - ts} ms)`;
      } catch (e) {
        rep.sites[s.id] = "ERRO: " + (e as Error).message;
        await D.patchSource(s.id, { last_run_at: new Date().toISOString(), last_error: (e as Error).message }).catch(() => {});
      }
      if (next < sites.length) await sleep(pauseMs);
    }
  };
  await Promise.all([0, 1, 2].map(lane));
}

// ---------- 2. Canais do YouTube ----------
const YT = "https://www.googleapis.com/youtube/v3";
async function resolveChannel(env: Env, s: Source): Promise<{ id: string; subs: number | null } | null> {
  // custa 100 unidades da cota (de 10.000/dia), e só acontece uma vez por canal
  const r = await getJson<{ items?: { id: { channelId: string } }[] }>(
    `${YT}/search?part=snippet&type=channel&maxResults=1&regionCode=BR&q=${encodeURIComponent(s.yt_query ?? s.name)}&key=${env.YOUTUBE_API_KEY}`);
  const id = r.items?.[0]?.id?.channelId;
  return id ? { id, subs: null } : null;
}

/** refreshAll = true pede ao YouTube os detalhes de todos os vídeos do feed (views e duração atualizados);
 *  false pede só os vídeos que ainda não estão no banco (economiza cota). */
async function collectChannels(env: Env, sources: Source[], rep: Report, daily: boolean, acc?: Acc, refreshAll = true) {
  const D = db(env);
  const chans = sources.filter((s) => s.kind === "canal");
  if (!env.YOUTUBE_API_KEY) rep.avisos.push("Sem YOUTUBE_API_KEY: canais novos não são localizados e lives não são detectadas.");

  // a) localizar canais ainda sem id
  for (const s of chans.filter((c) => !c.yt_channel_id)) {
    if (!env.YOUTUBE_API_KEY) { rep.canais[s.id] = "aguardando chave do YouTube"; continue; }
    try {
      const found = await resolveChannel(env, s);
      if (found) { s.yt_channel_id = found.id; await D.patchSource(s.id, { yt_channel_id: found.id }); }
      else rep.canais[s.id] = "canal não encontrado: ajuste yt_query";
    } catch (e) { rep.canais[s.id] = "ERRO ao localizar: " + (e as Error).message; }
  }
  const ready = chans.filter((c) => c.yt_channel_id);

  // b) vídeos recentes pelo feed público (não gasta cota)
  const perChannel = new Map<string, FeedEntry[]>();
  await Promise.all(ready.map(async (s) => {
    try {
      const xml = await getText(`https://www.youtube.com/feeds/videos.xml?channel_id=${s.yt_channel_id}`);
      perChannel.set(s.id, videoEntriesForChannel(s, parseFeed(xml)).slice(0, 10));
    } catch (e) {
      rep.canais[s.id] = "ERRO no feed: " + (e as Error).message;
      await D.patchSource(s.id, { last_run_at: new Date().toISOString(), last_error: (e as Error).message }).catch(() => {});
    }
  }));

  // c) detalhes pela API: live agendada/ao vivo, horário, views, duração (1 unidade a cada 50 vídeos).
  //    Fora da atualização de hora em hora, os vídeos que já estão no banco ficam de fora: as views
  //    deles são renovadas na próxima hora e as lives são conferidas por refreshLives.
  const all = [...new Set([...perChannel.values()].flat().map((e) => e.videoId!))];
  const known = new Set<string>();
  if (!refreshAll && all.length) {
    const have = await D.select<{ id: string }>("items", `select=id&id=in.(${all.map((v) => "v_" + v).join(",")})`).catch(() => []);
    have.forEach((r) => known.add(r.id.slice(2)));
  }
  const ids = all.filter((v) => !known.has(v));
  const details = new Map<string, YtVideo>();
  if (env.YOUTUBE_API_KEY) {
    for (let i = 0; i < ids.length; i += 50) {
      try {
        const r = await getJson<{ items: YtVideo[] }>(
          `${YT}/videos?part=snippet,contentDetails,statistics,liveStreamingDetails&id=${ids.slice(i, i + 50).join(",")}&key=${env.YOUTUBE_API_KEY}`);
        r.items.forEach((v) => details.set(v.id, v));
      } catch (e) { rep.avisos.push("YouTube videos.list: " + (e as Error).message); }
    }
  }

  // d) gravar
  for (const s of ready) {
    const entries = perChannel.get(s.id);
    if (!entries) continue;
    const rows = entries.filter((e) => !known.has(e.videoId!)).map((e) => videoItem(s, e, details.get(e.videoId!)));
    const kept = entries.length - rows.length;
    try {
      if (acc) acc.items.push(...rows);
      await D.upsert("items", rows);
      await D.patchSource(s.id, { last_run_at: new Date().toISOString(), last_error: null });
      const lives = rows.filter((r) => r.kind === "live").length;
      rep.canais[s.id] = `${rows.length} vídeos${lives ? `, ${lives} live(s)` : ""}${kept ? `, ${kept} já no banco` : ""}`;
    } catch (e) { rep.canais[s.id] = "ERRO ao gravar: " + (e as Error).message; }
  }

  // e) 1 vez por dia: inscritos e novo ranking dos canais
  if (daily && env.YOUTUBE_API_KEY && ready.length) {
    try {
      const r = await getJson<{ items: { id: string; statistics?: { subscriberCount?: string } }[] }>(
        `${YT}/channels?part=statistics&id=${ready.map((s) => s.yt_channel_id).join(",")}&key=${env.YOUTUBE_API_KEY}`);
      const subs = new Map(r.items.map((c) => [c.id, Number(c.statistics?.subscriberCount ?? 0)]));
      const ordered = chans.filter((c) => !c.custom).sort((a, b) => (subs.get(b.yt_channel_id ?? "") ?? -1) - (subs.get(a.yt_channel_id ?? "") ?? -1));
      await Promise.all(ordered.map((s, i) => D.patchSource(s.id, { rank: i + 1, yt_subscribers: subs.get(s.yt_channel_id ?? "") ?? null })));
      rep.avisos.push("Ranking de canais atualizado pelos inscritos.");
    } catch (e) { rep.avisos.push("Inscritos: " + (e as Error).message); }
  }
}

// ---------- 3. Jogos ----------
// Jogos da temporada inteira e o resumo de cada jogo vêm do site da ESPN (grátis, sem chave):
// estádio, cidade, gols com minuto e autor, cartões, escalações e substituições.
// A tabela do Brasileirão, a rodada e o árbitro vêm do football-data.org.
export const ESPN_TEAM_ID = "6273";
export const ESPN_LEAGUES: { slug: string; name: string }[] = [
  { slug: "bra.1", name: "Brasileirão" },
  { slug: "bra.copa_do_brazil", name: "Copa do Brasil" },
  { slug: "conmebol.libertadores", name: "Libertadores" },
  { slug: "conmebol.sudamericana", name: "Sul-Americana" },
  { slug: "bra.camp.gaucho", name: "Gauchão" },
];
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer";

type EspnCompetitor = { homeAway: "home" | "away"; team: { id?: string; displayName?: string; shortDisplayName?: string; logos?: { href: string }[]; logo?: string };
  score?: { value?: number; displayValue?: string } | string | null };
export type EspnEvent = {
  id: string; date: string; seasonType?: { name?: string };
  competitions: { venue?: { fullName?: string; address?: { city?: string } }; status?: { type?: { state?: string; name?: string; completed?: boolean } };
    competitors: EspnCompetitor[]; notes?: { headline?: string }[] }[];
};

const CITY_FIX: Record<string, string> = { "Sao Paulo": "São Paulo", "Belem": "Belém", "Braganca Paulista": "Bragança Paulista", "Goiania": "Goiânia",
  "Florianopolis": "Florianópolis", "Chapeco": "Chapecó", "Cuiaba": "Cuiabá", "Maceio": "Maceió", "Vitoria": "Vitória", "Ribeirao Preto": "Ribeirão Preto",
  "Caxias do Sul": "Caxias do Sul", "Asuncion": "Assunção", "Bogota": "Bogotá", "Medellin": "Medellín", "Cordoba": "Córdoba" };
const ROUND_PT: [RegExp, string][] = [[/semi/i, "Semifinal"], [/quarter/i, "Quartas de final"], [/round of 16|octavos/i, "Oitavas de final"],
  [/round of 32/i, "1/16 de final"], [/knockout round playoff/i, "Playoffs"], [/group/i, "Fase de grupos"], [/^finals?$|playoffs?$/i, "Final"],
  [/third round|3rd round/i, "3ª fase"], [/second round|2nd round/i, "2ª fase"], [/first round|1st round/i, "1ª fase"], [/regular season|first stage/i, "Fase de classificação"]];

export function roundPt(name: string | undefined): string | null {
  if (!name) return null;
  for (const [re, pt] of ROUND_PT) if (re.test(name.trim())) return pt;
  return null;
}
function scoreOf(c: EspnCompetitor): number | null {
  const s = c.score;
  if (s == null) return null;
  const v = typeof s === "string" ? Number(s) : s.value ?? Number(s.displayValue);
  return Number.isFinite(v) ? Number(v) : null;
}
export function espnStatus(t: { state?: string; name?: string; completed?: boolean } | undefined): string {
  if (!t) return "TIMED";
  if (/postponed/i.test(t.name ?? "")) return "POSTPONED";
  if (/cancel|abandon/i.test(t.name ?? "")) return "CANCELLED";
  if (t.completed || t.state === "post") return "FINISHED";
  if (t.state === "in") return /half_?time/i.test(t.name ?? "") ? "PAUSED" : "IN_PLAY"; // STATUS_HALFTIME (não STATUS_FIRST_HALF/SECOND_HALF)
  return "TIMED";
}
export function espnMatchRow(ev: EspnEvent, competition: string) {
  const c = ev.competitions[0];
  const home = c.competitors.find((x) => x.homeAway === "home")!, away = c.competitors.find((x) => x.homeAway === "away")!;
  const status = espnStatus(c.status?.type);
  const played = status === "FINISHED" || status === "IN_PLAY" || status === "PAUSED";
  const name = (x: EspnCompetitor) => x.team.shortDisplayName ?? x.team.displayName ?? "?";
  const logo = (x: EspnCompetitor) => x.team.logos?.[0]?.href ?? x.team.logo ?? null;
  const city = c.venue?.address?.city ?? null;
  return {
    id: Number(ev.id), competition, round: roundPt(ev.seasonType?.name),
    home_team: name(home), away_team: name(away), home_logo: logo(home), away_logo: logo(away),
    kickoff_at: ev.date, venue: c.venue?.fullName ?? null, city: city ? (CITY_FIX[city] ?? city) : null, status,
    home_goals: played ? scoreOf(home) : null, away_goals: played ? scoreOf(away) : null,
    note: c.notes?.[0]?.headline ?? null, updated_at: new Date().toISOString(),
  };
}

// ----- resumo do jogo -----
export type MatchEvent = { min: string; side: "home" | "away" | null;
  type: "gol" | "penalti" | "contra" | "amarelo" | "vermelho" | "sub" | "penalti_perdido" | PeriodType | PlayType; player: string; other?: string | null;
  /** Lances do ge: nome do lance (ex.: "Lateral no ataque") e ordem no tempo de jogo. */
  label?: string; k?: number; g?: 1;
  /** Marco criado pela situação do jogo (a ESPN não mandou). */
  auto?: 1 };
/** Lances do jogo (narração da ESPN ou lance a lance do ge): chutes, bola na trave, cruzamentos perigosos, escanteios, impedimentos,
 * paradas por lesão, laterais, faltas, jogadas perigosas, VAR e outros lances. */
export type PlayType = "chute_gol" | "chute_fora" | "chute_bloqueado" | "trave" | "cruzamento" | "escanteio" | "impedimento" | "parada"
  | "chute" | "lateral" | "falta" | "perigo" | "var" | "lance";
/** Marcos do jogo (sem jogador): início, intervalo, 2º tempo, fim do tempo normal, prorrogação e pênaltis. */
export type PeriodType = "inicio" | "intervalo" | "segundo_tempo" | "fim_tempo" | "prorrogacao" | "penaltis" | "fim_jogo";
/** Situação do jogo ao vivo, gravada pelo modo "ao vivo" (a cada minuto durante o jogo). */
export type LiveInfo = { clock: string | null; period: number | null; state: string | null; done: boolean; at: string };
export type Player = { n: string | null; name: string; pos: string; in?: string | null; out?: string | null; goals?: number; card?: "amarelo" | "vermelho" | null };
export type Lineup = { team: string; formation: string | null; starters: Player[]; bench: Player[]; src?: "ge" };
export type TeamStats = Partial<Record<(typeof STAT_KEYS)[number], number>>;
export type MatchDetails = { v: number; events: MatchEvent[]; lineups: { home: Lineup | null; away: Lineup | null }; attendance: number | null;
  stats: { home: TeamStats | null; away: TeamStats | null }; live?: LiveInfo;
  /** Lance a lance do ge: endereço da página do jogo e quando foi lida pela última vez. */
  ge?: GeInfo };
export type GeInfo = { url: string | null; at: string | null; tried?: string | null; n?: number };
/** Versão do formato do resumo: subir quando mudar, para o coletor baixar de novo os jogos antigos. */
export const DETAILS_V = 2;
export const STAT_KEYS = ["possessionPct", "totalShots", "shotsOnTarget", "wonCorners", "foulsCommitted", "yellowCards", "redCards",
  "offsides", "saves", "accuratePasses", "totalPasses"] as const;

type EspnSummary = {
  header?: { competitions?: { competitors?: { homeAway: string; score?: string; team?: { id?: string; displayName?: string } }[];
    status?: { displayClock?: string; period?: number; type?: { state?: string; name?: string; completed?: boolean; detail?: string; shortDetail?: string } } }[] };
  keyEvents?: { type?: { text?: string; type?: string }; clock?: { value?: number; displayValue?: string }; period?: { number?: number }; team?: { id?: string; displayName?: string } | null; participants?: { athlete?: { displayName?: string } }[] | null }[];
  commentary?: EspnComment[];
  rosters?: { homeAway?: string; team?: { id?: string; displayName?: string }; formation?: string;
    roster?: { jersey?: string; starter?: boolean; subbedIn?: boolean; subbedOut?: boolean; athlete?: { displayName?: string }; position?: { abbreviation?: string; name?: string } }[] }[];
  gameInfo?: { attendance?: number };
  boxscore?: { teams?: { homeAway?: string; team?: { id?: string; displayName?: string }; statistics?: { name?: string; displayValue?: string }[] }[] };
};

export function posPt(abbr = "", name = ""): string {
  const a = abbr.toUpperCase(), n = name.toLowerCase();
  if (a === "G" || n.includes("goalkeeper")) return "GOL";
  if (n.includes("defender") || /^(D|CD|CB|LB|RB|WB)/.test(a)) return "DEF";
  if (n.includes("midfield") || /^(M|DM|CM|AM|LM|RM)/.test(a)) return "MEI";
  if (n.includes("forward") || n.includes("striker") || /^(F|CF|ST|LW|RW|A)/.test(a)) return "ATA";
  return a || "—";
}
export function periodType(slug = "", text = ""): PeriodType | null {
  const t = (slug + " " + text).toLowerCase();
  if (/kickoff|kick-off/.test(t)) return "inicio";
  if (/halftime|half-time/.test(t)) return "intervalo";
  if (/start-2nd-half|start 2nd half|second half begins/.test(t)) return "segundo_tempo";
  if (/end-regular-time|end regular time/.test(t)) return "fim_tempo";
  if (/extra-time|extra time/.test(t) && /start|begin/.test(t)) return "prorrogacao";
  if (/shootout/.test(t) && /start|begin/.test(t)) return "penaltis";
  return null;
}
function eventType(text: string): MatchEvent["type"] | null {
  const t = text.toLowerCase();
  if (t.includes("own goal")) return "contra";
  if (t.includes("penalty") && (t.includes("missed") || t.includes("saved"))) return "penalti_perdido";
  if (t.includes("penalty") && (t.includes("scored") || t.includes("goal"))) return "penalti";
  if (t === "goal" || t.startsWith("goal")) return "gol";
  if (t.includes("red") || t.includes("second yellow")) return "vermelho";
  if (t.includes("yellow")) return "amarelo";
  if (t.includes("substitution")) return "sub";
  return null;
}
type EspnComment = { text?: string; sequence?: number; time?: { value?: number; displayValue?: string };
  play?: { type?: { type?: string; text?: string }; team?: { id?: string; displayName?: string } | null; period?: { number?: number };
    clock?: { value?: number; displayValue?: string }; participants?: { athlete?: { displayName?: string } }[] | null } | null };

const SHOT_FROM: [RegExp, string][] = [
  [/six yard box/, "da pequena área"], [/very close range/, "de muito perto"], [/outside the box/, "de fora da área"],
  [/centre of the box/, "do meio da área"], [/left side of the box/, "pela esquerda da área"], [/right side of the box/, "pela direita da área"],
  [/more than (35|40) yards|long range/, "de muito longe"], [/difficult angle/, "de ângulo difícil"], [/direct free kick/, "em cobrança de falta"],
];
/** Descreve um chute em português a partir do texto da ESPN (ex.: "chute de esquerda de fora da área"). */
export function shotPt(text: string): string {
  const t = text.toLowerCase();
  const how = /header/.test(t) ? "cabeceio" : /right footed/.test(t) ? "chute de direita" : /left footed/.test(t) ? "chute de esquerda" : "chute";
  const from = SHOT_FROM.find(([re]) => re.test(t))?.[1];
  return from ? `${how} ${from}` : how;
}
function outcomePt(type: string, text: string): string | null {
  const t = text.toLowerCase();
  if (type === "shot-on-target") { const k = text.match(/saved .*? by (.+?) \(/); return k ? `defesa de ${k[1]}` : "o goleiro defende"; }
  if (type === "shot-blocked") return "bloqueado pela defesa";
  if (type === "shot-hit-woodwork") return /crossbar|the bar/.test(t) ? "no travessão" : /left post/.test(t) ? "na trave esquerda" : /right post/.test(t) ? "na trave direita" : "na trave";
  if (/close, but misses|just a bit/.test(t)) return "raspando a trave";
  if (/too high|over the bar|high and wide/.test(t)) return "por cima do gol";
  if (/misses to the left|wide to the left/.test(t)) return "para fora, pela esquerda";
  if (/misses to the right|wide to the right/.test(t)) return "para fora, pela direita";
  return "para fora";
}
function contextPt(text: string): string | null {
  const t = text.toLowerCase();
  return /following a corner/.test(t) ? "após escanteio" : /fast break/.test(t) ? "em contra-ataque" : /set piece/.test(t) ? "em bola parada" : null;
}
/** Lances da narração da ESPN (os que não são gol, cartão nem substituição, que já vêm dos "keyEvents"). */
export function playsFromCommentary(list: EspnComment[], sideOf: (team?: { id?: string; displayName?: string } | null) => "home" | "away" | null): (MatchEvent & { k: number })[] {
  const out: (MatchEvent & { k: number })[] = [];
  for (const c of list) {
    const p = c.play, type = p?.type?.type ?? "", text = c.text ?? "";
    if (!p || !text) continue;
    const side = sideOf(p.team);
    if (!side) continue;
    const min = p.clock?.displayValue ?? c.time?.displayValue ?? "";
    const k = orderKey(p.period?.number, c.time?.value ?? p.clock?.value, min, c.sequence);
    const named = text.match(/^(?:[A-Z][a-z]+ [a-z]+\. )?(.+?) \(([^)]+)\)/);
    const player = named?.[1] ?? p.participants?.[0]?.athlete?.displayName ?? "";
    if (type.startsWith("shot-")) {
      const assist = text.match(/Assisted by (.+?)(?: with (a cross|a through ball|a headed pass))?(?: following [^.]*)?\.\s*$/);
      const cross = assist?.[2] === "a cross";
      const parts = [shotPt(text), outcomePt(type, text), contextPt(text)];
      if (assist && !cross) parts.push(`passe de ${assist[1]}`);
      const t: PlayType = type === "shot-hit-woodwork" ? "trave" : cross ? "cruzamento"
        : type === "shot-on-target" ? "chute_gol" : type === "shot-blocked" ? "chute_bloqueado" : "chute_fora";
      if (t === "trave" && cross) parts.push(`cruzamento de ${assist![1]}`);
      out.push({ min, side, type: t, player, other: (t === "cruzamento" ? `${assist![1]} cruza para ${player} · ` : "") + parts.filter(Boolean).join(" · "), k });
    } else if (type === "corner-awarded") {
      const by = text.match(/Conceded by (.+?)\.\s*$/)?.[1];
      out.push({ min, side, type: "escanteio", player: "", other: by ? `cedido por ${by}` : null, k });
    } else if (type === "offside") {
      out.push({ min, side, type: "impedimento", player: text.match(/\. (.+?) is caught offside/)?.[1] ?? player, other: null, k });
    } else if (type === "start-delay" && /injury/i.test(text)) {
      const who = text.match(/injury (.+?) \(/)?.[1];
      out.push({ min, side, type: "parada", player: who ?? "", other: "atendimento médico", k });
    }
  }
  return out;
}
/** Ordem cronológica: tempo do jogo, segundos (os acréscimos contam pelo minuto mostrado) e ordem da narração. */
export function orderKey(period: number | undefined, secs: number | undefined, display: string, seq?: number): number {
  const m = display.match(/(\d+)'(?:\+(\d+)')?/);
  let t = secs ?? 0;
  if (m) { const shown = (Number(m[1]) + Number(m[2] ?? 0) - 1) * 60; if (shown > t) t = shown; }
  const per = period ?? (m && Number(m[1]) > 45 && !m[2] ? 2 : 1);
  return per * 1e7 + t * 1e3 + (seq ?? 500) % 1000;
}

export function summaryToDetails(s: EspnSummary, gePlays?: MatchEvent[]): MatchDetails {
  const comps = s.header?.competitions?.[0]?.competitors ?? [];
  const sideOf = (team?: { id?: string; displayName?: string } | null): "home" | "away" | null => {
    const c = comps.find((x) => (team?.id && x.team?.id === team.id) || (team?.displayName && x.team?.displayName === team.displayName));
    return c ? (c.homeAway === "home" ? "home" : "away") : null;
  };
  const events: MatchEvent[] = [];
  // gols, cartões e substituições pegam o segundo exato na narração (acréscimos vêm todos como 45:00 nos keyEvents)
  const precise = new Map<string, { secs?: number; seq?: number }>();
  for (const c of s.commentary ?? []) {
    const p = c.play; if (!p?.type?.type) continue;
    const key = `${p.type.type}|${p.clock?.displayValue ?? ""}|${p.participants?.[0]?.athlete?.displayName ?? ""}`;
    if (!precise.has(key)) precise.set(key, { secs: c.time?.value, seq: c.sequence });
  }
  const keys: number[] = [];
  for (const e of s.keyEvents ?? []) {
    const period = periodType(e.type?.type, e.type?.text);
    const min = e.clock?.displayValue ?? "";
    const pc = precise.get(`${e.type?.type ?? ""}|${min}|${e.participants?.[0]?.athlete?.displayName ?? ""}`);
    if (period) {
      if (events.some((x) => x.type === period)) continue;
      // início de cada tempo vem antes de tudo daquele tempo; intervalo e fim, depois
      const per = e.period?.number;
      const k = period === "inicio" || period === "segundo_tempo" || period === "prorrogacao" ? (per ?? (period === "inicio" ? 1 : 2)) * 1e7
        : period === "penaltis" ? 9e7 : (per ?? 1) * 1e7 + 9.9e6;
      events.push({ min, side: null, type: period, player: "" }); keys.push(k); continue;
    }
    const type = eventType(e.type?.text ?? ""); const side = sideOf(e.team);
    const names = (e.participants ?? []).map((p) => p.athlete?.displayName ?? "").filter(Boolean);
    if (!type || !side || !names.length) continue;
    events.push({ min, side, type, player: names[0], other: names[1] ?? null });
    keys.push(orderKey(e.period?.number, pc?.secs ?? e.clock?.value, min, pc?.seq));
  }
  // lances: o lance a lance do ge (em português, mais completo) quando houver; se não, a narração da ESPN
  const plays: (MatchEvent & { k: number })[] = gePlays?.length ? gePlays.map((e) => ({ ...e, k: e.k ?? 0 })) : playsFromCommentary(s.commentary ?? [], sideOf);
  if (plays.length) {
    // junta os lances com os eventos principais, em ordem de tempo
    const all = [...events.map((e, i) => ({ e, k: keys[i], i })), ...plays.map(({ k, ...e }, j) => ({ e: (e.g ? { ...e, k } : e) as MatchEvent, k, i: 1000 + j }))];
    all.sort((a, b) => a.k - b.k || a.i - b.i);
    events.splice(0, events.length, ...all.map((x) => x.e));
  }
  const lineup = (want: "home" | "away"): Lineup | null => {
    const r = (s.rosters ?? []).find((x) => (x.homeAway ? x.homeAway === want : sideOf(x.team) === want));
    if (!r?.roster?.length) return null;
    const mine = events.filter((e) => e.side === want);
    const toPlayer = (p: NonNullable<typeof r.roster>[number]): Player => {
      const name = p.athlete?.displayName ?? "?";
      const subIn = mine.find((e) => e.type === "sub" && e.player === name);
      const subOut = mine.find((e) => e.type === "sub" && e.other === name);
      const goals = events.filter((e) => (e.type === "gol" || e.type === "penalti") && e.player === name && e.side === want).length;
      const red = mine.some((e) => e.type === "vermelho" && e.player === name), yellow = mine.some((e) => e.type === "amarelo" && e.player === name);
      return { n: p.jersey ?? null, name, pos: posPt(p.position?.abbreviation, p.position?.name), in: subIn?.min ?? null, out: subOut?.min ?? null,
        goals: goals || undefined, card: red ? "vermelho" : yellow ? "amarelo" : null };
    };
    return { team: r.team?.displayName ?? "", formation: r.formation ?? null,
      starters: r.roster.filter((p) => p.starter).map(toPlayer), bench: r.roster.filter((p) => !p.starter).map(toPlayer) };
  };
  const stats = (want: "home" | "away"): TeamStats | null => {
    const b = (s.boxscore?.teams ?? []).find((x) => (x.homeAway ? x.homeAway === want : sideOf(x.team) === want));
    if (!b?.statistics?.length) return null;
    const out: TeamStats = {};
    for (const st of b.statistics) {
      const k = st.name as (typeof STAT_KEYS)[number];
      const n = Number(st.displayValue);
      if ((STAT_KEYS as readonly string[]).includes(k) && st.displayValue !== "" && Number.isFinite(n)) out[k] = n;
    }
    return Object.keys(out).length ? out : null;
  };
  return { v: DETAILS_V, events, lineups: { home: lineup("home"), away: lineup("away") }, attendance: s.gameInfo?.attendance || null,
    stats: { home: stats("home"), away: stats("away") } };
}

// ---------- Lance a lance do ge ----------
// A ESPN só narra os lances (chutes, escanteios...) de alguns campeonatos; na Copa do Brasil, por exemplo, só traz cartões.
// A página do jogo no ge (ge.globo.com/.../jogo/DD-MM-AAAA/time-time.ghtml) traz o lance a lance em português, com as
// escalações. O modo ao vivo lê essa página a cada ~10 s e transforma cada lance em um item da timeline, com o time do lance.
type GeAthlete = { popularName?: string; name?: string; shirtNumber?: string; position?: { initials?: string } | null; substitutedBy?: unknown };
type GeSquad = { lineUp?: GeAthlete[]; bench?: GeAthlete[]; formation?: string | null };
type GeRawPlay = { id?: string; moment?: string; title?: string; period?: { id?: string; abbreviation?: string } | null;
  playType?: { id?: string; label?: string } | null; body?: { blocks?: { text?: string }[] } | null;
  details?: { team?: { slug?: string; abbreviation?: string } | null; athlete?: { name?: string; popularName?: string; position?: unknown } | null } | null };

/** Lê o JSON (objeto ou lista) que começa logo depois de `marker` no HTML. */
export function jsonAfter(html: string, marker: string): unknown | null {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  let i = at + marker.length;
  while (i < html.length && html[i] !== "[" && html[i] !== "{") i++;
  const start = i;
  let depth = 0, str = false;
  for (; i < html.length; i++) {
    const c = html[i];
    if (str) { if (c === "\\") i++; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") { depth--; if (depth === 0) break; }
  }
  try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
}
export const normPt = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const STOP = new Set(["de", "da", "do", "dos", "das", "e", "jr", "junior", "filho", "neto"]);
function gePos(ini = ""): string {
  if (ini === "GOL") return "GOL";
  if (/^(ZA|LA|ZAG)/.test(ini)) return "DEF";
  if (/^(VOL|MC|ME|MEI|MEC|MD|MAT)/.test(ini)) return "MEI";
  if (/^(ATA|PD|PE|CA|SA)/.test(ini)) return "ATA";
  return ini || "—";
}
type Who = { name: string; side: "home" | "away"; gk: boolean };
/** Jogadores citados no texto, na ordem em que aparecem (nome completo do ge primeiro; sobrenome sozinho só se não for ambíguo). */
export function mentions(text: string, people: Who[]): { who: Who; at: number; end: number }[] {
  const t = normPt(text);
  const found: { who: Who; at: number; end: number; full: boolean }[] = [];
  const find = (needle: string, who: Who, full: boolean) => {
    if (needle.length < 3) return;
    const re = new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "g");
    for (let m; (m = re.exec(t));) { const at = m.index + m[1].length; found.push({ who, at, end: at + needle.length, full }); }
  };
  const tokenOwners = new Map<string, Who[]>();
  for (const p of people) {
    const full = normPt(p.name);
    find(full, p, true);
    for (const tok of full.split(/\s+/)) if (tok !== full && !STOP.has(tok)) tokenOwners.set(tok, [...(tokenOwners.get(tok) ?? []), p]);
  }
  const fullNames = new Set(people.map((p) => normPt(p.name)));
  for (const [tok, owners] of tokenOwners) {
    if (fullNames.has(tok)) continue; // "Marlon" é o nome de um jogador; não vale como sobrenome de "Marlon Freitas"
    const sides = new Set(owners.map((o) => o.side));
    if (owners.length === 1 || sides.size === 1) find(tok, owners[0], false);
  }
  // tira os trechos que ficam dentro de um nome maior ("Marlon" dentro de "Marlon Freitas")
  found.sort((a, b) => a.at - b.at || (b.end - b.at) - (a.end - a.at));
  const out: { who: Who; at: number; end: number }[] = [];
  for (const f of found) { const last = out[out.length - 1]; if (last && f.at < last.end) continue; out.push(f); }
  return out;
}
/** Minuto no formato da ESPN (20', 45'+2', 67') e posição na linha do tempo, a partir do "moment" do ge (19:47 do 1º tempo...). */
export function geClock(moment: string | undefined, periodId = "", seq = 0): { min: string; k: number } | null {
  const m = (moment ?? "").match(/^(\d+):(\d+)/);
  if (!m) return null;
  const mm = Number(m[1]), ss = Number(m[2]);
  const pid = periodId.toUpperCase();
  const extra = /PRORROGA/.test(pid);
  const second = /SEGUNDO/.test(pid);
  if (!extra && !second && !/PRIMEIRO/.test(pid)) return null; // pré-jogo, intervalo, pênaltis
  const per = extra ? (second ? 4 : 3) : second ? 2 : 1;
  const base = [0, 0, 45, 90, 105][per], len = per <= 2 ? 45 : 15;
  const abs = mm >= base ? mm : mm + base; // o ge pode contar o 2º tempo a partir de 0 ou de 45
  const end = base + len;
  const min = abs >= end ? `${end}'+${abs - end + 1}'` : `${abs + 1}'`;
  return { min, k: per * 1e7 + (abs * 60 + ss) * 1e3 + (seq % 1000) };
}
const SHOT = /finaliz|chut|cabece|arremat|emend|bate (de|com|para|firme|colocado|cruzado|rasteiro)|bateu|testa |toque de cobertura|voleio|bicicleta/;
const SAVE = /defes|defend|espalm|encaix|salva|goleiro [a-z ]{0,30}(fica|segura|pega)|nas maos d/;
const BLOCK = /bloque|travad|trava |desvia|afasta|corta|na zaga|interce/;
const WIDE = /para fora|por cima|ao lado|pela linha de fundo|tiro de meta|longe do gol|sem direcao|raspando|isola|passa perto/;
const COMMIT = /comete (a |uma |nova )?falta|faz (a |uma )?falta|derruba|falta (em|sobre|de) |atinge|parado com falta/;
/** Tipo do lance e quem ganhou (ou atacou), pelo texto do ge. */
export function classifyGe(textIn: string, title: string, playType: string, people: Who[], teams: { home: string[]; away: string[] },
  geTeam: "home" | "away" | null, geAthleteGk: boolean): { type: PlayType; label: string; side: "home" | "away" | null } {
  const text = normPt(textIn), all = normPt(title + " " + textIn);
  const opp = (x: "home" | "away" | null) => x === "home" ? "away" : x === "away" ? "home" : null;
  const ms = mentions(textIn, people);
  const field = ms.find((m) => !m.who.gk) ?? null;
  let actor: "home" | "away" | null = field?.who.side ?? null;
  // sem jogador citado: nome do time no texto ("Palmeiras troca passes"), ou time marcado pelo ge (se for o goleiro, o lance é do outro time)
  const teamAt = (side: "home" | "away") => Math.min(...teams[side].map((w) => { const r = new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).exec(text); return r ? r.index : 1e9; }));
  const hAt = teamAt("home"), aAt = teamAt("away");
  const defendingWord = (at: number) => /(defesa|gol|goleiro|area|campo de defesa|zaga|marcacao) d[oa]s? $/.test(text.slice(Math.max(0, at - 30), at + 1));
  let byName: "home" | "away" | null = null;
  if (hAt < 1e9 || aAt < 1e9) { const first = hAt <= aAt ? "home" : "away"; byName = defendingWord(Math.min(hAt, aAt)) ? opp(first) : first; }
  if (!actor) actor = byName ?? (geTeam ? (geAthleteGk ? opp(geTeam) : geTeam) : null);
  if (!field && ms.length && !actor) actor = opp(ms[0].who.side); // só o goleiro citado: quem atacou foi o outro time
  // time dito com todas as letras: "escanteio para o Grêmio", "lateral a favor do Palmeiras"
  const explicit = (what: string): "home" | "away" | null => {
    for (const side of ["home", "away"] as const) for (const w of teams[side])
      if (new RegExp(`${what}[a-z ]{0,25}(a favor d[oa]|para o|para a|do|da) ${w}`).test(all)) return side;
    return null;
  };
  const before = (re: RegExp) => { const r = re.exec(text); if (!r) return null; const m = ms.filter((x) => x.at < r.index).pop(); return m?.who ?? null; };
  const attack = /campo de ataque|no ataque|perto da area|entrada da area|na area|intermediaria/.test(text);
  if (playType === "VAR" || /\bvar\b/.test(all)) return { type: "var", label: "VAR", side: explicit("(escanteio|lateral|falta|penalti|var|revis|monitor)") };
  if (/\btrave|travessao|no poste/.test(text)) return { type: "trave", label: "Bola na trave!", side: actor };
  if (/penalti|penalidade/.test(all) && !/defende o penalti|perde o penalti|desperdica/.test(text))
    return { type: "perigo", label: /assinala|marca|marcou|e penalti|pede/.test(all) ? "Pênalti marcado" : "Pênalti", side: explicit("(penalti|penalidade)") ?? actor };
  if (/atendimento|sangramento|machuc|lesao|sente dores|sente a coxa|cai no gramado/.test(text)) return { type: "parada", label: "Jogo parado", side: actor };
  if (SHOT.test(text)) {
    if (SAVE.test(all)) return { type: "chute_gol", label: "Chute no gol", side: actor };
    if (WIDE.test(text)) return { type: "chute_fora", label: "Chute para fora", side: actor };
    if (BLOCK.test(text)) return { type: "chute_bloqueado", label: "Chute bloqueado", side: actor };
    return { type: "chute", label: "Finalização", side: actor };
  }
  if (/escanteio/.test(text)) {
    let side = explicit("escanteio");
    if (!side) {
      // "Fulano manda para escanteio": quem mandou é da defesa, se foi o único citado
      const def = before(/(desvia|manda|mandar|afasta|tira|corta|joga|coloca|espalma|da um tapa)[a-z ]{0,20}(para|pela linha de fundo e)? ?escanteio|cede o escanteio|concede/);
      side = def && field && def === field.who && ms.filter((x) => !x.who.gk).length === 1 ? opp(def.side) : actor;
    }
    return { type: "escanteio", label: "Escanteio", side };
  }
  if (/impedi/.test(text)) return { type: "impedimento", label: "Impedimento", side: actor };
  if (/\blateral\b/.test(text) && /(cobra|cobranca|cobrar|arremess|marca|sai pela|pela lateral|lateral (para|a favor)|cobrado)/.test(text)) {
    let side = explicit("lateral");
    if (!side) side = /sai pela lateral|pela lateral|marca lateral|marca o lateral|nao consegue|erra|perde/.test(text) && !/cobra/.test(text) ? opp(actor) : actor;
    return { type: "lateral", label: attack ? "Lateral no ataque" : "Lateral", side };
  }
  if (/falta/.test(text)) {
    let side = explicit("falta");
    if (!side) side = COMMIT.test(text) ? opp(actor) : actor; // quem comete a falta é citado primeiro; a falta é para o outro time
    return { type: "falta", label: /perigos|perto da area|entrada da area|na area|intermediaria|frontal/.test(text) ? "Falta perigosa" : "Falta", side };
  }
  if (/perigo|chance|quase|cruz|grande area|dentro da area|na area|contra-ataque|contra ataque|cara a cara|livre/.test(all)
    || (title && title === title.toUpperCase() && /[A-Z]/.test(title))) return { type: "perigo", label: "Jogada perigosa", side: actor };
  if (/pressao|pressiona|posse|campo de ataque|toca a bola|troca passes/.test(all)) return { type: "lance", label: /pressao|pressiona/.test(all) ? "Pressão" : "Posse de bola", side: actor };
  return { type: "lance", label: "Lance", side: actor };
}
const GE_SKIP = /cart[aã]o|^gol|substitui|resumo|intervalo|fim de jogo/i;
/** Lances, escalações e times da página do jogo no ge. */
export function parseGe(html: string, homeName: string, awayName: string): { plays: MatchEvent[]; lineups: { home: Lineup | null; away: Lineup | null } } {
  const raw = (jsonAfter(html, "plays: Array.from(") as GeRawPlay[] | null) ?? [];
  const squads = jsonAfter(html, '"squads":') as { homeTeam?: GeSquad; awayTeam?: GeSquad } | null;
  // o mandante do ge é o mesmo da ESPN? (confere pelo nome; se trocado, inverte)
  const geHome = (html.match(/"homeTeam":\s*\{\s*"@type":\s*"SportsTeam",\s*"name":\s*"([^"]+)"/)?.[1]) ?? homeName;
  const swap = normPt(geHome).slice(0, 5) !== normPt(homeName).slice(0, 5) && normPt(geHome).slice(0, 5) === normPt(awayName).slice(0, 5);
  const sideOfGe = (s: "home" | "away") => (swap ? (s === "home" ? "away" : "home") : s);
  const people: Who[] = [];
  const lineups: { home: Lineup | null; away: Lineup | null } = { home: null, away: null };
  for (const [key, s] of [["homeTeam", "home"], ["awayTeam", "away"]] as const) {
    const sq = squads?.[key]; if (!sq) continue;
    const side = sideOfGe(s);
    const toP = (a: GeAthlete): Player => ({ n: a.shirtNumber ?? null, name: a.popularName || a.name || "?", pos: gePos(a.position?.initials) });
    for (const a of [...(sq.lineUp ?? []), ...(sq.bench ?? [])]) if (a.popularName || a.name) people.push({ name: a.popularName || a.name!, side, gk: a.position?.initials === "GOL" });
    if (sq.lineUp?.length) lineups[side] = { team: side === "home" ? homeName : awayName, formation: sq.formation ?? null, starters: sq.lineUp.map(toP), bench: (sq.bench ?? []).map(toP), src: "ge" };
  }
  const words = (n: string) => [normPt(n), ...(/gr[eê]mio/i.test(n) ? ["gremio", "gremista", "tricolor", "imortal"] : [])];
  const teams = { home: words(homeName), away: words(awayName) };
  const slugSide = new Map<string, "home" | "away">();
  for (const [s, n] of [["home", homeName], ["away", awayName]] as const) slugSide.set(normPt(n).replace(/[^a-z0-9]+/g, "-"), s);
  const plays: MatchEvent[] = [];
  raw.forEach((p, i) => {
    const type = p.playType?.id ?? "";
    if (type !== "NORMAL" && type !== "VAR" && type !== "IMPORTANT" && GE_SKIP.test(p.playType?.label ?? type)) return;
    if (/SUMMARY|CARD|GOAL|GOL|SUBST/.test(type)) return;
    const text = (p.body?.blocks ?? []).map((b) => b.text ?? "").join(" ").replace(/\s+/g, " ").trim();
    const title = (p.title ?? "").trim();
    if (!text) return;
    if (/^(come[cç]a|recome[cç]a|termina|fim d|final d|apita|bola rolando)/i.test(text) || /^apita o [aá]rbitro|^fim de/i.test(title)) return;
    const c = geClock(p.moment, p.period?.id ?? p.period?.abbreviation ?? "", raw.length - i);
    if (!c) return;
    const slug = p.details?.team?.slug ?? "";
    const geTeam = slugSide.get(slug) ?? [...slugSide].find(([k]) => k.startsWith(slug.slice(0, 5)) && slug)?.[1] ?? null;
    const ath = normPt(p.details?.athlete?.popularName ?? p.details?.athlete?.name ?? "");
    const gk = !!ath && people.some((x) => x.gk && (ath.includes(normPt(x.name)) || normPt(x.name).includes(ath.split(" ")[0])));
    const cl = classifyGe(text, title, type, people, teams, geTeam, gk);
    const other = (title && !/^lance$/i.test(title) ? `${title.replace(/A{3,}/g, "A")}: ` : "") + (text.length > 260 ? text.slice(0, 257) + "…" : text);
    plays.push({ min: c.min, side: cl.side, type: cl.type, label: cl.label, player: "", other, k: c.k, g: 1 });
  });
  plays.sort((a, b) => (a.k ?? 0) - (b.k ?? 0));
  return { plays, lineups };
}
/** Data do jogo no formato do endereço do ge (DD-MM-AAAA, horário de Brasília). */
export function geDate(kickoff: string): string {
  const d = new Date(Date.parse(kickoff) - 3 * 3600_000);
  return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
}
export const GE_COMP: Record<string, string> = {
  "Brasileirão": "futebol/brasileirao-serie-a", "Copa do Brasil": "futebol/copa-do-brasil", "Libertadores": "futebol/libertadores",
  "Sul-Americana": "futebol/copa-sul-americana", "Gauchão": "rs/futebol/campeonato-gaucho",
};
const geSlug = (n: string) => normPt(n).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** Acha o endereço do jogo no ge: link na página do Grêmio no ge (com a data do jogo) ou montado pelo campeonato e times. */
export function geUrlFromTeamPage(html: string, kickoff: string): string | null {
  const date = geDate(kickoff);
  const re = new RegExp(`https://ge\\.globo\\.com/[a-z0-9/-]*/jogo/${date}/[a-z0-9-]*gremio[a-z0-9-]*\\.ghtml`, "g");
  return html.match(re)?.[0] ?? null;
}
async function geFetch(url: string): Promise<{ status: number; html: string }> {
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(12000) });
  return { status: r.status, html: r.ok ? await r.text() : "" };
}
const GE_EVERY = 9_000; // o ge guarda a página em cache por 10 s; o modo ao vivo roda a cada 10 s
/** Lê (a cada execução do modo ao vivo, ~10 s) o lance a lance do ge para o jogo; devolve null se não for hora de ler. */
export async function liveGe(m: LiveMatch, prev: GeInfo | undefined, now: Date): Promise<{ info: GeInfo; plays: MatchEvent[]; lineups: { home: Lineup | null; away: Lineup | null } } | null> {
  if (prev?.at && now.getTime() - Date.parse(prev.at) < GE_EVERY) return null;
  let url = prev?.url ?? null;
  if (!url) {
    if (prev?.tried && now.getTime() - Date.parse(prev.tried) < 5 * 60_000) return null;
    try { url = geUrlFromTeamPage((await geFetch("https://ge.globo.com/rs/futebol/times/gremio/")).html, m.kickoff_at); } catch { /* tenta montar */ }
    if (!url && GE_COMP[m.competition]) {
      const guess = `https://ge.globo.com/${GE_COMP[m.competition]}/jogo/${geDate(m.kickoff_at)}/${geSlug(m.home_team)}-${geSlug(m.away_team)}.ghtml`;
      try { if ((await geFetch(guess)).status === 200) url = guess; } catch { /* sem ge */ }
    }
    if (!url) return { info: { url: null, at: null, tried: now.toISOString() }, plays: [], lineups: { home: null, away: null } };
  }
  const r = await geFetch(url);
  if (r.status !== 200) return { info: { url: null, at: null, tried: now.toISOString() }, plays: [], lineups: { home: null, away: null } };
  const g = parseGe(r.html, m.home_team, m.away_team);
  return { info: { url, at: now.toISOString(), n: g.plays.length }, ...g };
}

type FdMatch = {
  id: number; utcDate: string; status: string; matchday?: number | null; stage?: string;
  referees?: { name?: string; type?: string }[];
};
/** Rodada e árbitro do football-data, ligados ao jogo da ESPN pelo horário de início. */
export function fdExtras(list: FdMatch[]): Map<string, { round: string | null; referee: string | null }> {
  const m = new Map<string, { round: string | null; referee: string | null }>();
  for (const x of list) {
    const ref = x.referees?.find((r) => !r.type || r.type === "REFEREE")?.name ?? null;
    m.set(new Date(x.utcDate).toISOString(), { round: x.matchday ? `Rodada ${x.matchday}` : null, referee: ref });
  }
  return m;
}

// ---------- Escudos guardados no nosso próprio Supabase ----------
// Os escudos da ESPN e do football-data nem sempre abrem no celular do torcedor. Por isso o coletor
// copia cada escudo (uma vez só) para o Storage do Supabase (pasta pública "escudos") e grava no banco
// o endereço da cópia, que o app sempre consegue abrir.
export function crestKey(url: string): string | null {
  const espn = url.match(/espncdn\.com\/.*teamlogos\/soccer\/\d+\/(\d+)\.png/i);
  if (espn) return `espn-${espn[1]}.png`;
  const liga = url.match(/espncdn\.com\/.*leaguelogos\/soccer\/\d+\/(\d+)\.png/i);
  if (liga) return `espn-liga-${liga[1]}.png`;
  const fd = url.match(/crests\.football-data\.org\/(\w+)\.(png|svg)/i);
  if (fd) return `fd-${fd[1]}.${fd[2].toLowerCase()}`;
  return null;
}
async function mirrorCrests(env: Env, rep: Report, urls: (string | null | undefined)[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const base = env.SUPABASE_URL.replace(/\/$/, "") + "/storage/v1";
  const h = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
  const pub = (k: string) => `${base}/object/public/escudos/${k}`;
  const want = [...new Set(urls.filter((u): u is string => !!u && !u.includes("/storage/v1/")))];
  if (!want.length) return out;
  let have = new Set<string>();
  try {
    const r = await fetch(`${base}/object/list/escudos`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ prefix: "", limit: 1000 }) });
    if (r.ok) have = new Set(((await r.json()) as { name: string }[]).map((x) => x.name));
  } catch { /* segue sem a lista */ }
  let copied = 0;
  for (const url of want) {
    const k = crestKey(url);
    if (!k) continue;
    if (have.has(k)) { out.set(url, pub(k)); continue; }
    if (copied >= 40) continue; // o resto fica para a próxima execução
    try {
      // da ESPN pega uma versão pequena (96 px), mais leve para o celular
      const src = k.startsWith("espn-") ? `https://a.espncdn.com/combiner/i?img=${encodeURIComponent(new URL(url).pathname)}&w=96&h=96` : url;
      let img = await fetch(src, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(10000) });
      if (!img.ok && src !== url) img = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(10000) });
      if (!img.ok) throw new Error(`HTTP ${img.status}`);
      const body = new Uint8Array(await img.arrayBuffer());
      const type = k.endsWith(".svg") ? "image/svg+xml" : "image/png";
      const up = await fetch(`${base}/object/escudos/${k}`, { method: "POST", headers: { ...h, "content-type": type, "x-upsert": "true", "cache-control": "max-age=604800" }, body });
      if (!up.ok) throw new Error(`Storage ${up.status} ${(await up.text()).slice(0, 120)}`);
      out.set(url, pub(k)); copied++;
    } catch (e) { rep.avisos.push(`Escudo ${k}: ${(e as Error).message}`); }
  }
  return out;
}
/** Troca o endereço dos escudos pela cópia guardada (quando existe). */
function applyMirror<T extends Record<string, unknown>>(rows: T[], fields: string[], m: Map<string, string>) {
  for (const r of rows) for (const f of fields) { const u = r[f] as string | null; if (u && m.has(u)) (r as Record<string, unknown>)[f] = m.get(u); }
}

// ----- temporadas -----
/** Temporada de um jogo: o ano no horário de Brasília. */
export const seasonOf = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).getUTCFullYear();
/** Temporadas procuradas na fonte: a do ano e, de outubro em diante, também a seguinte (tabelas novas saem no fim do ano). */
export function seasonsToFetch(now: Date): number[] {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 9 ? [y, y + 1] : [y];
}
/** Jogos futuros que estavam no banco e sumiram da fonte (remarcados com outro código, ou cancelados). */
export function staleMatchIds(before: { id: number; kickoff_at: string }[], now: { id: number }[], at: Date): number[] {
  const have = new Set(now.map((r) => r.id));
  const from = at.getTime() - 2 * 86400_000;
  return before.filter((b) => !have.has(b.id) && Date.parse(b.kickoff_at) > from).map((b) => b.id);
}
const fmtBr = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", ...o });
/** Aviso quando sai a tabela de um campeonato do ano (ou chega um lote de jogos novos, ex.: fase de grupos). */
export function newTableAlerts(before: { id: number; competition: string; kickoff_at: string }[],
  rows: { id: number; competition: string; kickoff_at: string; home_team: string; away_team: string }[], now: Date): Alert[] {
  if (!before.length) return []; // banco vazio (primeira coleta): nada é "novidade"
  const old = new Set(before.map((b) => b.id));
  const had = new Set(before.map((b) => `${b.competition}|${seasonOf(b.kickoff_at)}`));
  const fresh = new Map<string, typeof rows>();
  for (const r of rows) {
    if (old.has(r.id) || Date.parse(r.kickoff_at) < now.getTime()) continue;
    const k = `${r.competition}|${seasonOf(r.kickoff_at)}`;
    fresh.set(k, [...(fresh.get(k) ?? []), r]);
  }
  const out: Alert[] = [];
  for (const [k, list] of fresh) {
    const first = !had.has(k);
    if (!first && list.length < 3) continue; // 1 ou 2 jogos novos = rodada marcada, sem aviso
    const [comp, season] = k.split("|");
    list.sort((a, b) => a.kickoff_at.localeCompare(b.kickoff_at));
    const m = list[0];
    const when = `${fmtBr(m.kickoff_at, { weekday: "short" }).replace(".", "")} ${fmtBr(m.kickoff_at, { day: "2-digit", month: "2-digit" })} às ${fmtBr(m.kickoff_at, { hour: "2-digit", minute: "2-digit" })}`;
    out.push({ key: `tabela:${comp}:${season}:${m.kickoff_at.slice(0, 10)}`, kind: "jogo",
      title: first ? `Saiu a tabela do ${comp} ${season}` : `Novos jogos do Grêmio no ${comp} ${season}`,
      body: `${list.length} jogo${list.length > 1 ? "s" : ""} do Grêmio marcado${list.length > 1 ? "s" : ""}. ${first ? "Estreia" : "Primeiro"}: ${m.home_team} x ${m.away_team}, ${when}.`,
      url: `${APP_URL}/jogos?comp=${encodeURIComponent(comp)}&temporada=${season}` });
  }
  return out;
}

async function collectMatches(env: Env, rep: Report, now: Date) {
  const espnH = { "user-agent": UA, accept: "application/json" };
  // 3a. calendário e resultados da temporada, por campeonato
  const rows: ReturnType<typeof espnMatchRow>[] = [];
  const season = now.getUTCFullYear();
  // a partir de outubro também procura a temporada seguinte: as tabelas do ano novo (Gauchão, Brasileirão,
  // Libertadores...) entram no app assim que a fonte publica, sem precisar mexer em nada
  for (const lg of ESPN_LEAGUES) {
    for (const y of seasonsToFetch(now)) {
      for (const extra of ["", "&fixture=true"]) {
        try {
          const r = await getJson<{ events?: EspnEvent[] }>(`${ESPN}/${lg.slug}/teams/${ESPN_TEAM_ID}/schedule?season=${y}${extra}`, espnH);
          for (const ev of r.events ?? []) if (ev.competitions?.[0]?.competitors?.length === 2) rows.push(espnMatchRow(ev, lg.name));
        } catch (e) { rep.avisos.push(`Jogos ${lg.name} ${y}: ${(e as Error).message}`); }
      }
    }
  }
  const unique = [...new Map(rows.map((r) => [r.id, r])).values()];
  const before = await db(env).select<{ id: number; competition: string; kickoff_at: string }>("matches", "select=id,competition,kickoff_at");

  // 3b. rodada e árbitro (football-data), quando disponível
  if (env.FOOTBALL_DATA_KEY) {
    try {
      const fd = await getJson<{ matches: FdMatch[] }>(`https://api.football-data.org/v4/teams/${env.GREMIO_FD_TEAM_ID ?? "1767"}/matches?dateFrom=${season}-01-01&dateTo=${season}-12-31`,
        { "X-Auth-Token": env.FOOTBALL_DATA_KEY });
      const ex = fdExtras(fd.matches);
      for (const r of unique) {
        const x = ex.get(new Date(r.kickoff_at).toISOString());
        if (x) Object.assign(r, { round: x.round ?? r.round, referee: x.referee });
      }
    } catch (e) { rep.avisos.push("Árbitros/rodadas: " + (e as Error).message); }
  }
  for (const r of unique) if (!("referee" in r)) Object.assign(r, { referee: null });
  if (!unique.length) { rep.jogos = "nenhum jogo encontrado"; return; }
  applyMirror(unique, ["home_logo", "away_logo"], await mirrorCrests(env, rep, unique.flatMap((r) => [r.home_logo, r.away_logo])));
  await db(env).upsert("matches", unique);
  // tira jogos futuros que sumiram da fonte (remarcados com outro código); os já jogados ficam guardados para sempre
  // (na virada do ano a fonte deixa de mandar a temporada anterior, e os resultados não podem sumir do app)
  const gone = staleMatchIds(before, unique, now);
  if (gone.length) await db(env).del("matches", `id=in.(${gone.join(",")})&status=not.in.(FINISHED,AWARDED)`);
  rep.jogos = `${unique.length} jogos`;
  // tabela nova (ex.: saiu a tabela do Gauchão 2027): avisa quem quer notificações de jogos
  const novas = newTableAlerts(before, unique, now);
  if (novas.length) { await db(env).insertIgnore("alerts", novas); rep.jogos += `, ${novas.length} tabela(s) nova(s)`; }

  // 3c. resumo dos jogos encerrados (até 20 por vez, para não abusar do site)
  const leagueOf = Object.fromEntries(ESPN_LEAGUES.map((l) => [l.name, l.slug]));
  const recent = Date.now() - 3 * 86400000;
  const need = unique.filter((r) => r.status === "FINISHED").sort((a, b) => b.kickoff_at.localeCompare(a.kickoff_at));
  const have = await db(env).select<{ id: number; details_at: string | null; v: number | null }>("matches", "select=id,details_at,v:details->v&details=not.is.null");
  const done = new Map(have.filter((h) => Number(h.v) >= DETAILS_V).map((h) => [h.id, h.details_at]));
  const todo = need.filter((r) => !done.has(r.id) || (Date.parse(r.kickoff_at) > recent && Date.parse(done.get(r.id) ?? "") < Date.parse(r.kickoff_at) + 4 * 3600000)).slice(0, 20);
  let ok = 0;
  for (const r of todo) {
    try {
      const s = await getJson<EspnSummary>(`${ESPN}/${leagueOf[r.competition]}/summary?event=${r.id}`, espnH, 20000);
      await db(env).patch("matches", `id=eq.${r.id}`, { details: summaryToDetails(s), details_at: new Date().toISOString() });
      ok++;
    } catch (e) { rep.avisos.push(`Resumo do jogo ${r.id}: ${(e as Error).message}`); }
  }
  if (todo.length) rep.jogos += `, ${ok} resumos`;

  await collectOtherStandings(env, rep, now);
}

/** 3d. Tabela oficial do Brasileirão (football-data), a cada execução (10 min), e logo depois a tabela ao vivo. */
async function collectStandings(env: Env, rep: Report, now: Date) {
  if (env.FOOTBALL_DATA_KEY) {
    try {
      const st = await getJson<{ season?: { startDate?: string }; standings: { type: string; table: FdRow[] }[] }>("https://api.football-data.org/v4/competitions/BSA/standings", { "X-Auth-Token": env.FOOTBALL_DATA_KEY });
      const total = st.standings.find((s) => s.type === "TOTAL")?.table ?? [];
      const year = Number(st.season?.startDate?.slice(0, 4)) || now.getUTCFullYear();
      const srows = total.map((r) => ({ ...standingRow(r), season: year }));
      applyMirror(srows, ["crest"], await mirrorCrests(env, rep, srows.map((r) => r.crest)));
      await db(env).upsert("standings", srows, "position");
      rep.avisos.push(`Tabela oficial: ${total.length} times`);
    } catch (e) { rep.avisos.push("Tabela oficial: ERRO " + (e as Error).message); }
  }
  try { rep.avisos.push("Tabela ao vivo: " + (await updateLiveTable(env, now)).info); }
  catch (e) { rep.avisos.push("Tabela ao vivo: ERRO " + (e as Error).message); }
}

// 3e. classificação dos outros campeonatos com grupos/tabela (ESPN): Gauchão, Libertadores, Sul-Americana
const ESPN_STANDINGS = "https://site.api.espn.com/apis/v2/sports/soccer";
type EspnStandEntry = { team: { id?: string; displayName?: string; logos?: { href: string }[] }; stats: { name: string; value?: number }[] };
type EspnStandings = { children?: { name?: string; standings?: { entries?: EspnStandEntry[] } }[]; seasons?: { year?: number }[] };
/** Ano da classificação: o que aparece no nome dos grupos (ex.: "2027 Campeonato Gaucho"), senão o ano pedido. */
export function standingsSeason(st: EspnStandings, asked: number): number {
  for (const c of st.children ?? []) { const m = (c.name ?? "").match(/\b(20\d\d)\b/); if (m) return Number(m[1]); }
  return asked;
}
export function groupPt(name: string): string {
  const g = name.match(/group\s+([A-Z0-9]+)/i);
  return g ? `Grupo ${g[1].toUpperCase()}` : "";
}
export function espnStandingRows(competition: string, st: EspnStandings) {
  const rows: Record<string, unknown>[] = [];
  for (const c of st.children ?? []) {
    const grp = groupPt(c.name ?? "");
    const entries = (c.standings?.entries ?? []).map((e) => {
      const v = (n: string) => Number(e.stats.find((x) => x.name === n)?.value ?? 0);
      return { e, v };
    }).sort((a, b) => (a.v("rank") || 99) - (b.v("rank") || 99) || b.v("points") - a.v("points"));
    entries.forEach(({ e, v }, i) => {
      const name = e.team.displayName ?? "?";
      rows.push({
        competition, grp, position: v("rank") || i + 1, team_id: Number(e.team.id) || null, team: name, crest: e.team.logos?.[0]?.href ?? null,
        played: v("gamesPlayed"), won: v("wins"), draw: v("ties"), lost: v("losses"), points: v("points"),
        goals_for: v("pointsFor"), goals_against: v("pointsAgainst"), goal_diff: v("pointDifferential"),
        form: null, is_gremio: GREMIO_RE.test(name), updated_at: new Date().toISOString(),
      });
    });
  }
  return rows;
}
/** Logos de campeonato que o app mostra pelo endereço guardado no Storage (ESPN não abre no celular). */
export const LEAGUE_LOGOS = ["https://a.espncdn.com/i/leaguelogos/soccer/500/58.png"]; // Libertadores
/** Mesma classificação devolvida para dois anos (a ESPN repete a temporada atual): guarda só uma vez. */
export const standingsSig = (rows: { grp?: unknown; team?: unknown }[]) => rows.map((r) => `${r.grp}:${r.team}`).sort().join("|");
async function collectOtherStandings(env: Env, rep: Report, now: Date) {
  const espnH = { "user-agent": UA, accept: "application/json" };
  await mirrorCrests(env, rep, LEAGUE_LOGOS).catch(() => null);
  for (const lg of ESPN_LEAGUES.filter((l) => ["Gauchão", "Libertadores", "Sul-Americana"].includes(l.name))) {
    // do ano mais novo para o mais antigo: em dezembro já entram os grupos do ano seguinte (ex.: Gauchão 2027)
    const seen = new Set<string>();
    for (const y of [...seasonsToFetch(now)].reverse()) {
      try {
        // a ESPN às vezes guarda o campeonato do ano Y como "temporada Y-1" (caso do Gauchão)
        let st = await getJson<EspnStandings>(`${ESPN_STANDINGS}/${lg.slug}/standings?season=${y}`, espnH);
        if (!st.children?.length) {
          const prev = await getJson<EspnStandings>(`${ESPN_STANDINGS}/${lg.slug}/standings?season=${y - 1}`, espnH);
          if (prev.children?.some((c) => (c.name ?? "").includes(String(y)))) st = prev;
        }
        const season = standingsSeason(st, y);
        const rows = espnStandingRows(lg.name, st).map((r) => ({ ...r, season }));
        if (!rows.some((r) => r.is_gremio)) continue; // o Grêmio não joga esse campeonato nesse ano
        const sig = standingsSig(rows);
        if (seen.has(sig)) continue;
        seen.add(sig);
        applyMirror(rows, ["crest"], await mirrorCrests(env, rep, rows.map((r) => r.crest as string | null)));
        await db(env).del("standings_groups", `competition=eq.${encodeURIComponent(lg.name)}&season=eq.${season}`);
        await db(env).upsert("standings_groups", rows, "competition,season,grp,position");
        rep.jogos += `, ${lg.name} ${season}: ${rows.length} times`;
      } catch (e) { rep.avisos.push(`Classificação ${lg.name} ${y}: ${(e as Error).message}`); }
    }
  }
}

type FdRow = {
  position: number; team: { id: number; name?: string; shortName?: string; crest?: string };
  playedGames: number; form?: string | null; won: number; draw: number; lost: number;
  points: number; goalsFor: number; goalsAgainst: number; goalDifference: number;
};
export function standingRow(r: FdRow) {
  const name = r.team.shortName ?? r.team.name ?? "?";
  return {
    position: r.position, team_id: r.team.id, team: name, crest: r.team.crest ?? null,
    played: r.playedGames, won: r.won, draw: r.draw, lost: r.lost, points: r.points,
    goals_for: r.goalsFor, goals_against: r.goalsAgainst, goal_diff: r.goalDifference,
    form: r.form ?? null, is_gremio: GREMIO_RE.test(name) || GREMIO_RE.test(r.team.name ?? ""),
    updated_at: new Date().toISOString(),
  };
}

// ---------- 5. Jogo ao vivo ----------
// O agendamento "jogo-ao-vivo" chama o coletor a cada minuto com ?aovivo=1. Só trabalha quando há jogo do
// Grêmio entre 90 min antes e 4 h depois do início: atualiza placar, situação (minuto, intervalo, fim),
// lances e escalações, e cria os avisos (notificações) de escalação, início, intervalo, 2º tempo, gols,
// cartões e fim de jogo. Assim que o jogo termina, o app já mostra o próximo jogo.
export type LiveMatch = {
  id: number; competition: string; home_team: string; away_team: string; kickoff_at: string; status: string;
  home_goals: number | null; away_goals: number | null; details: MatchDetails | null;
};
export type Alert = {
  key: string; kind: "noticia" | "video" | "live" | "jogo"; source_id?: string | null; match_id?: number | null;
  title: string; body?: string | null; url?: string | null; sent_at?: string | null;
};
const isGremio = (name: string) => /gr[eê]mio/i.test(name);
export const APP_URL = "https://borgesvagnervbs-ux.github.io/APP-GREMIO";

/** Situação atual de um jogo a partir do resumo da ESPN. */
export function liveFromSummary(s: EspnSummary, now = new Date(), ge?: { info?: GeInfo; plays: MatchEvent[]; lineups?: { home: Lineup | null; away: Lineup | null } }) {
  const c = s.header?.competitions?.[0];
  const status = espnStatus(c?.status?.type);
  const played = status === "FINISHED" || status === "IN_PLAY" || status === "PAUSED";
  const score = (side: string) => {
    const v = Number(c?.competitors?.find((x) => x.homeAway === side)?.score);
    return played && Number.isFinite(v) ? v : null;
  };
  const det = summaryToDetails(s, ge?.plays);
  if (ge?.lineups) for (const side of ["home", "away"] as const) if (!det.lineups[side] && ge.lineups[side]) det.lineups[side] = ge.lineups[side];
  if (ge?.info) det.ge = ge.info;
  addPeriodMarks(det.events, status, c?.status?.period ?? null);
  const clock = status === "PAUSED" ? "Intervalo" : status === "FINISHED" ? "Encerrado" : status === "IN_PLAY" ? (c?.status?.displayClock ?? null) : null;
  det.live = { clock, period: c?.status?.period ?? null, state: c?.status?.type?.state ?? null, done: status === "FINISHED", at: now.toISOString() };
  return { status, home_goals: score("home"), away_goals: score("away"), details: det };
}

/** 1º tempo ("45'+2'" ainda é 1º tempo) ou 2º tempo pelo minuto mostrado. */
function halfOf(min: string): 1 | 2 | null {
  const m = min.match(/^(\d+)'(\+)?/);
  if (!m) return null;
  const n = Number(m[1]);
  return n <= 45 ? 1 : 2;
}
/** Marcos que faltam (início, fim do 1º tempo, início do 2º, fim de jogo), pela situação do jogo na ESPN:
 * em vários campeonatos a ESPN não manda esses marcos na lista de lances. */
export function addPeriodMarks(ev: MatchEvent[], status: string, period: number | null) {
  const has = (t: MatchEvent["type"]) => ev.some((e) => e.type === t);
  const started = ["IN_PLAY", "PAUSED", "FINISHED"].includes(status);
  if (!started) return;
  if (!has("inicio")) ev.unshift({ min: "1'", side: null, type: "inicio", player: "" });
  const second = (period ?? 0) >= 2 || (status === "FINISHED" && ev.some((e) => halfOf(e.min) === 2));
  if (status === "PAUSED" || second) {
    // fim do 1º tempo: logo depois do último lance do 1º tempo
    let at = ev.length;
    if (second) { const i = ev.findIndex((e) => e.type !== "inicio" && halfOf(e.min) === 2); at = i < 0 ? ev.length : i; }
    if (!has("intervalo")) ev.splice(at, 0, { min: "45'", side: null, type: "intervalo", player: "" });
    if (second && !has("segundo_tempo")) {
      const j = ev.findIndex((e) => e.type === "intervalo");
      ev.splice(j + 1, 0, { min: "46'", side: null, type: "segundo_tempo", player: "", auto: 1 });
    }
  }
  if (status === "FINISHED" && !has("fim_jogo")) ev.push({ min: "", side: null, type: "fim_jogo", player: "" });
}

/** Avisos do jogo a partir da situação atual. Cada aviso tem uma chave única: repetir não gera aviso duplicado. */
export function matchAlerts(m: LiveMatch, cur: { status: string; home_goals: number | null; away_goals: number | null; details: MatchDetails }): Alert[] {
  const out: Alert[] = [];
  const g = isGremio(m.home_team) ? "home" : "away";
  const placar = `${m.home_team} ${cur.home_goals ?? 0} x ${cur.away_goals ?? 0} ${m.away_team}`;
  const jogo = `${m.home_team} x ${m.away_team}`;
  const url = `${APP_URL}/jogo/${m.id}`;
  const add = (k: string, title: string, body: string) => out.push({ key: `m${m.id}:${k}`, kind: "jogo", match_id: m.id, title, body, url });
  const d = cur.details, ev = d.events ?? [];
  const mine = d.lineups?.[g];
  const started = ["IN_PLAY", "PAUSED", "FINISHED"].includes(cur.status);
  // escalação lida do ge com o jogo já começado não vira aviso (chegaria atrasada)
  if (mine?.starters?.length && !(mine.src === "ge" && started)) {
    add("escalacao", "Escalação do Grêmio confirmada", `${mine.formation ? mine.formation + ": " : ""}${mine.starters.map((p) => p.name.split(" ").slice(-1)[0]).join(", ")}`);
  }
  if (started || ev.some((e) => e.type === "inicio")) add("inicio", "Começou o jogo!", `${jogo} · ${m.competition}`);
  if (cur.status === "PAUSED" || ev.some((e) => e.type === "intervalo")) add("intervalo", "Fim do 1º tempo", placar);
  // 2º tempo: só avisa no começo dele (não manda o aviso atrasado se o marco só apareceu no fim do jogo)
  const clockMin = parseInt(d.live?.clock ?? "", 10);
  const st2 = ev.find((e) => e.type === "segundo_tempo");
  if (st2 && (!st2.auto || (cur.status === "IN_PLAY" && (isNaN(clockMin) || clockMin <= 60)))) add("segundo_tempo", "Começou o 2º tempo", placar);
  const seen = new Map<string, number>();
  for (const e of ev) {
    if (!["gol", "penalti", "contra", "amarelo", "vermelho"].includes(e.type) || !e.side) continue;
    const k = `${e.type}:${e.player}`; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    const team = e.side === "home" ? m.home_team : m.away_team;
    // na ESPN, o time de um gol contra já é o time beneficiado (quem ganhou o gol)
    const scorer = e.side;
    if (e.type === "gol" || e.type === "penalti" || e.type === "contra") {
      const ours = scorer === g;
      const how = e.type === "penalti" ? " (pênalti)" : e.type === "contra" ? " (contra)" : "";
      add(`${k}:${n}`, ours ? "GOL DO GRÊMIO! ⚽" : `Gol do ${scorer === "home" ? m.home_team : m.away_team}`, `${e.min} ${e.player}${how} · ${placar}`);
    } else {
      add(`${k}:${n}`, e.type === "vermelho" ? "Cartão vermelho" : "Cartão amarelo", `${e.min} ${e.player} (${team}) · ${placar}`);
    }
  }
  if (cur.status === "FINISHED") add("fim", "Fim de jogo", placar);
  return out;
}

export async function runLive(env: Env, now = new Date()): Promise<Record<string, unknown>> {
  const D = db(env);
  const from = new Date(now.getTime() - 4 * 3600_000).toISOString(), to = new Date(now.getTime() + 90 * 60_000).toISOString();
  const rows = await D.select<LiveMatch>("matches",
    `select=id,competition,home_team,away_team,kickoff_at,status,home_goals,away_goals,details&kickoff_at=gte.${from}&kickoff_at=lte.${to}`);
  const todo = rows.filter((m) => !["POSTPONED", "CANCELLED"].includes(m.status) && !(m.status === "FINISHED" && m.details?.live?.done));
  const rep: Record<string, unknown> = { jogos: todo.map((m) => m.id) };
  // sorteio da Libertadores: no dia, grupos e linha do tempo atualizados a cada minuto
  try { rep.sorteio = await collectDraws(env, now, "aovivo"); } catch (e) { rep.sorteio = "ERRO: " + (e as Error).message; }
  // tabela do Brasileirão ao vivo: atualiza enquanto houver jogo da rodada em andamento (do Grêmio ou não)
  let lt: Awaited<ReturnType<typeof updateLiveTable>> | null = null;
  try {
    const soon = new Date(now.getTime() + 5 * 60_000).toISOString(), ago = new Date(now.getTime() - 3 * 3600_000).toISOString();
    const brOn = await D.select<{ id: number }>("br_round", `select=id&status=not.in.(FINISHED,POSTPONED,CANCELLED)&kickoff_at=lte.${soon}&kickoff_at=gte.${ago}&limit=1`);
    if (brOn.length || todo.some((m) => m.competition === "Brasileirão")) { lt = await updateLiveTable(env, now); rep.tabela = lt.info; }
  } catch (e) { rep.tabela = "ERRO: " + (e as Error).message; }
  if (!todo.length) return { ...rep, avisos: await sendPending(env, now) };
  const leagueOf = Object.fromEntries(ESPN_LEAGUES.map((l) => [l.name, l.slug]));
  // durante o jogo, confere 1 vez por minuto se as narrações (lives) continuam no ar
  if (now.getUTCSeconds() < 10) rep.lives = await refreshLives(env, now).catch((e) => "ERRO " + (e as Error).message);
  const alerts: Alert[] = [];
  for (const m of todo) {
    try {
      const s = await getJson<EspnSummary>(`${ESPN}/${leagueOf[m.competition]}/summary?event=${m.id}`, { "user-agent": UA, accept: "application/json" }, 20000);
      // lance a lance do ge (a cada ~10 s); nas outras vezes, repete os lances e escalações já guardados
      let ge: Parameters<typeof liveFromSummary>[2];
      try {
        const g = isGremio(m.home_team) || isGremio(m.away_team) ? await liveGe(m, m.details?.ge, now) : null;
        ge = g ?? { info: m.details?.ge, plays: (m.details?.events ?? []).filter((e) => e.g), lineups: m.details?.lineups };
        if (g) rep[`ge${m.id}`] = g.info.url ? `${g.plays.length} lances` : "sem página no ge";
      } catch (e) {
        rep[`ge${m.id}`] = "ERRO: " + (e as Error).message;
        ge = { info: m.details?.ge, plays: (m.details?.events ?? []).filter((x) => x.g), lineups: m.details?.lineups };
      }
      const cur = liveFromSummary(s, now, ge);
      await D.patch("matches", `id=eq.${m.id}`, { ...cur, details_at: now.toISOString(), updated_at: now.toISOString() });
      const list = matchAlerts(m, cur);
      // primeira vez que o modo ao vivo vê um jogo já começado: guarda os avisos como "já enviados" (não dispara tudo de uma vez)
      const firstLook = !m.details?.live && cur.status !== "TIMED";
      alerts.push(...list.map((a) => firstLook ? { ...a, sent_at: now.toISOString() } : a));
      if (m.competition === "Brasileirão" && lt?.table.length) {
        try {
          const prev = await D.select<{ key: string; state: NoteState }>("match_notes", `select=key,state&match_id=eq.${m.id}&order=created_at.desc,id.desc`);
          const notes = tableNotes(m, cur, lt.base, lt.games, prev[0]?.state ?? null, prev.some((p) => p.key.endsWith(":fim")));
          await D.insertIgnore("match_notes", notes.map((n) => ({ ...n, created_at: now.toISOString() })));
        } catch (e) { rep.comentarios = "ERRO: " + (e as Error).message; }
      }
      rep[String(m.id)] = `${cur.status} ${cur.home_goals ?? "-"}x${cur.away_goals ?? "-"} ${cur.details.live?.clock ?? ""}`.trim();
    } catch (e) { rep[String(m.id)] = "ERRO: " + (e as Error).message; }
  }
  await D.insertIgnore("alerts", alerts);
  return { ...rep, avisos: await sendPending(env, now) };
}

// ---------- 5b. Tabela do Brasileirão AO VIVO e comentários na timeline ----------
// A tabela oficial (football-data, tabela "standings") demora a contar os jogos que acabaram. Por isso o servidor
// guarda os jogos do dia (ESPN, tabela "br_round") e monta a tabela ao vivo ("standings_live"): a oficial mais os
// placares dos jogos em andamento ou recém-encerrados que ela ainda não contou. Para saber se a oficial já contou um
// jogo, cada jogo guarda quantos jogos cada time tinha na tabela oficial antes de começar (home_before/away_before):
// se a oficial ainda mostra esse número, o jogo ainda não entrou e o servidor soma o placar.
export type StandRow = ReturnType<typeof standingRow>;
export type RoundGame = {
  id: number; kickoff_at: string; status: string; home_name: string; away_name: string;
  home_fd: number | null; away_fd: number | null; home_before: number | null; away_before: number | null;
  home_goals: number | null; away_goals: number | null; clock: string | null;
};
export type LiveRow = StandRow & { prev_position: number; live: boolean; playing: string | null; espn_name: string | null };

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
// nomes do football-data que não batem com os da ESPN
const FD_ALIAS: Record<string, string[]> = {
  paranaense: ["athleticopr", "athletico", "atleticoparanaense"], mineiro: ["atleticomg", "atleticomineiro"],
  americamineiro: ["americamg"], goianiense: ["atleticogo", "atleticogoianiense"], atleticogoianiense: ["atleticogo"],
  bragantino: ["redbullbragantino", "rbbragantino"], vascodagama: ["vasco"], clubedoremo: ["remo"], sportrecife: ["sport"],
  ceara: ["cearasc"], fortaleza: ["fortalezaec"],
};
/** Liga o time da ESPN ao time da tabela oficial (football-data) pelo nome. */
export function fdIdFor(names: string[], base: StandRow[]): number | null {
  const ns = names.filter(Boolean).map(norm);
  const same = base.find((r) => ns.includes(norm(r.team)) || (FD_ALIAS[norm(r.team)] ?? []).some((a) => ns.includes(a)));
  if (same) return same.team_id;
  const part = base.filter((r) => ns.some((n) => n.length >= 4 && (norm(r.team).includes(n) || n.includes(norm(r.team)))));
  return part.length === 1 ? part[0].team_id : null;
}
const isOn = (st: string) => st === "IN_PLAY" || st === "PAUSED";
/** Monta a tabela ao vivo: oficial + jogos que ela ainda não contou (em andamento ou já encerrados). */
export function liveTable(base: StandRow[], games: RoundGame[]): LiveRow[] {
  const rows = new Map(base.map((r) => [r.team_id, { ...r, prev_position: r.position, live: false, playing: null as string | null, espn_name: null as string | null }]));
  for (const g of games) {
    for (const [fd, name] of [[g.home_fd, g.home_name], [g.away_fd, g.away_name]] as const) { const r = fd != null ? rows.get(fd) : null; if (r) r.espn_name = name; }
    if (!(isOn(g.status) || g.status === "FINISHED") || g.home_goals == null || g.away_goals == null) continue;
    const sides = [[g.home_fd, g.home_before, g.home_goals, g.away_goals, g.away_name], [g.away_fd, g.away_before, g.away_goals, g.home_goals, g.home_name]] as const;
    for (const [fd, before, gf, ga, opp] of sides) {
      const r = fd != null ? rows.get(fd) : null;
      if (!r) continue;
      if (isOn(g.status)) { r.live = true; r.playing = `${gf} x ${ga} ${opp}${g.clock ? ` · ${g.clock}` : ""}`; }
      if (before == null || r.played > before) continue; // a tabela oficial já contou este jogo
      r.played++; r.goals_for += gf; r.goals_against += ga; r.goal_diff += gf - ga;
      if (gf > ga) { r.won++; r.points += 3; } else if (gf === ga) { r.draw++; r.points += 1; } else r.lost++;
    }
  }
  const list = [...rows.values()].sort((a, b) => b.points - a.points || b.won - a.won || b.goal_diff - a.goal_diff || b.goals_for - a.goals_for || a.prev_position - b.prev_position);
  return list.map((r, i) => ({ ...r, position: i + 1 }));
}
/** Data de hoje em Brasília no formato da ESPN (AAAAMMDD). */
export function brDate(now: Date): string {
  return new Date(now.getTime() - 3 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
}
/** Jogos do dia do Brasileirão (ESPN) no formato da tabela br_round; guarda o "antes" dos jogos que ainda não começaram. */
export function roundRows(events: EspnEvent[], base: StandRow[], have: Map<number, RoundGame>): RoundGame[] {
  const played = new Map(base.map((r) => [r.team_id, r.played]));
  const out: RoundGame[] = [];
  for (const ev of events) {
    const c = ev.competitions?.[0]; if (c?.competitors?.length !== 2) continue;
    const row = espnMatchRow(ev, "Brasileirão");
    const comp = (ha: string) => c.competitors.find((x) => x.homeAway === ha)!;
    const names = (x: EspnCompetitor) => [x.team.shortDisplayName ?? "", x.team.displayName ?? ""];
    const old = have.get(row.id);
    const home_fd = old?.home_fd ?? fdIdFor(names(comp("home")), base), away_fd = old?.away_fd ?? fdIdFor(names(comp("away")), base);
    // "antes": anotado quando o jogo ainda não terminou (jogo visto pela 1ª vez já encerrado fica sem, e não é somado)
    const before = (fd: number | null, prev: number | null | undefined) => prev !== undefined && prev !== null ? prev
      : fd != null && row.status !== "FINISHED" ? (played.get(fd) ?? null) : null;
    const clockTxt = (ev as unknown as { status?: { displayClock?: string } }).status?.displayClock ?? (c as unknown as { status?: { displayClock?: string } }).status?.displayClock ?? null;
    out.push({ id: row.id, kickoff_at: row.kickoff_at, status: row.status, home_name: row.home_team, away_name: row.away_team, home_fd, away_fd,
      home_before: before(home_fd, old?.home_before), away_before: before(away_fd, old?.away_before),
      home_goals: row.home_goals, away_goals: row.away_goals, clock: row.status === "PAUSED" ? "Intervalo" : row.status === "IN_PLAY" ? clockTxt : null });
  }
  return out;
}
/** Atualiza os jogos do dia e grava a tabela ao vivo. Devolve a tabela e os jogos usados. */
export async function updateLiveTable(env: Env, now = new Date(), fetchRound = true): Promise<{ table: LiveRow[]; games: RoundGame[]; base: StandRow[]; info: string }> {
  const D = db(env);
  const base = await D.select<StandRow>("standings", "select=*&order=position");
  if (!base.length) return { table: [], games: [], base, info: "sem tabela oficial" };
  let info = "";
  if (fetchRound) {
    try {
      const sb = await getJson<{ events?: EspnEvent[] }>(`${ESPN}/bra.1/scoreboard?dates=${brDate(now)}`, { "user-agent": UA, accept: "application/json" });
      const evs = sb.events ?? [];
      const have = evs.length ? await D.select<RoundGame>("br_round", `select=*&id=in.(${evs.map((e) => Number(e.id)).join(",")})`) : [];
      const rows = roundRows(evs, base, new Map(have.map((h) => [h.id, h])));
      await D.upsert("br_round", rows.map((r) => ({ ...r, updated_at: now.toISOString() })));
      if (now.getUTCMinutes() < 10) await D.del("br_round", `kickoff_at=lt.${new Date(now.getTime() - 10 * 86400_000).toISOString()}`);
      info = `${rows.length} jogos hoje (${rows.filter((r) => isOn(r.status)).length} em andamento)`;
    } catch (e) { info = "ERRO jogos do dia: " + (e as Error).message; }
  }
  const games = await D.select<RoundGame>("br_round", `select=*&kickoff_at=gte.${new Date(now.getTime() - 5 * 86400_000).toISOString()}`);
  const table = liveTable(base, games);
  await D.upsert("standings_live", table.map((r) => ({ ...r, updated_at: now.toISOString() })), "position");
  return { table, games, base, info };
}

// Comentários automáticos na timeline: depois de cada gol do jogo do Grêmio (e quando um gol em outro jogo muda a
// posição do Grêmio), o servidor escreve como fica o Grêmio na tabela. Ficam na tabela match_notes.
export type NoteState = { pos: number; above: number[]; hg: number; ag: number; pts: number; scores: Record<string, string> };
export type MatchNote = { key: string; match_id: number; min: string | null; goal: number | null; text: string | null; state: NoteState };
const ord = (n: number) => `${n}º`;
const andList = (a: string[]) => a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} e ${a[a.length - 1]}`;
function zoneMove(from: number, to: number, total: number): string {
  // vagas de 2026: 1º ao 7º Libertadores (5 diretas + 2 na fase prévia), 8º ao 13º Sul-Americana (o Grêmio já tem vaga pela Copa do Brasil)
  const z4 = (p: number) => p > total - 4, g6 = (p: number) => p <= 7, sula = (p: number) => p > 7 && p <= 13;
  if (to === 1 && from !== 1) return ", assumindo a liderança!";
  if (from === 1 && to !== 1) return ", perdendo a liderança";
  if (z4(from) && !z4(to)) return ", saindo da zona de rebaixamento!";
  if (!z4(from) && z4(to)) return ", entrando na zona de rebaixamento";
  if (!g6(from) && g6(to)) return ", entrando no G-7, zona da Libertadores!";
  if (g6(from) && !g6(to)) return sula(to) ? ", saindo do G-7 e indo para a zona da Sul-Americana" : ", saindo do G-7";
  if (!sula(from) && sula(to)) return ", entrando na zona da Sul-Americana!";
  if (sula(from) && !sula(to) && !g6(to)) return ", saindo da zona da Sul-Americana";
  return "";
}
function stateOf(table: LiveRow[], gid: number, hg: number, ag: number, games: RoundGame[]): NoteState {
  const me = table.find((r) => r.team_id === gid)!;
  return { pos: me.position, pts: me.points, above: table.filter((r) => r.position < me.position).map((r) => r.team_id), hg, ag,
    scores: Object.fromEntries(games.filter((g) => isOn(g.status) || g.status === "FINISHED").map((g) => [String(g.id), `${g.home_goals ?? 0}-${g.away_goals ?? 0}`])) };
}
/** Frase sobre a mudança de posição do Grêmio entre dois momentos. */
export function moveText(before: NoteState, after: NoteState, nameOf: (id: number) => string, total: number): { passed: string[]; passedBy: string[]; text: string } {
  const passed = before.above.filter((id) => !after.above.includes(id)).map(nameOf);
  const passedBy = after.above.filter((id) => !before.above.includes(id)).map(nameOf);
  const z = zoneMove(before.pos, after.pos, total);
  let text: string;
  if (after.pos < before.pos) text = `o Grêmio passa ${andList(passed)} e sobe para ${ord(after.pos)}${z || "!"}`;
  else if (after.pos > before.pos) text = `o Grêmio é ultrapassado por ${andList(passedBy)} e cai para ${ord(after.pos)}${z || "."}`;
  else if (passed.length || passedBy.length) text = `o Grêmio passa ${andList(passed)}, mas é ultrapassado por ${andList(passedBy)} e segue em ${ord(after.pos)}.`;
  else text = `o Grêmio segue em ${ord(after.pos)}, com ${after.pts} pontos.`;
  if (!/[.!]$/.test(text)) text += ".";
  return { passed, passedBy, text };
}
/** Comentários novos para o jogo do Grêmio no Brasileirão. "last" = último estado anotado (null na 1ª vez). */
export function tableNotes(m: LiveMatch, cur: { status: string; home_goals: number | null; away_goals: number | null; details: MatchDetails },
  base: StandRow[], games: RoundGame[], last: NoteState | null, hasFim: boolean): MatchNote[] {
  const me = base.find((r) => r.is_gremio); if (!me) return [];
  const gid = me.team_id;
  const hg = cur.home_goals ?? 0, ag = cur.away_goals ?? 0;
  const started = isOn(cur.status) || cur.status === "FINISHED";
  if (!started) return [];
  // o placar do jogo do Grêmio vem do resumo (mais rápido que o placar do dia)
  const withScore = (h: number, a: number) => games.map((g) => g.id === m.id ? { ...g, status: cur.status, home_goals: h, away_goals: a } : g);
  if (!games.some((g) => g.id === m.id)) return [];
  const nowGames = withScore(hg, ag);
  const now = stateOf(liveTable(base, nowGames), gid, hg, ag, nowGames);
  const min = cur.details.live?.clock ?? null;
  const key = (k: string) => `m${m.id}:${k}`;
  if (!last) return [{ key: key("base"), match_id: m.id, min, goal: null, text: null, state: now }];
  const names = new Map<number, string>();
  for (const g of games) { if (g.home_fd != null) names.set(g.home_fd, g.home_name); if (g.away_fd != null) names.set(g.away_fd, g.away_name); }
  const nameOf = (id: number) => names.get(id) ?? base.find((r) => r.team_id === id)?.team ?? "?";
  const total = base.length;
  const out: MatchNote[] = [];
  // 1) gols em outros jogos que mudaram a posição do Grêmio
  const ownBefore = withScore(last.hg, last.ag);
  const mid = stateOf(liveTable(base, ownBefore), gid, last.hg, last.ag, ownBefore);
  const changed = games.filter((g) => g.id !== m.id && (isOn(g.status) || g.status === "FINISHED") && last.scores[String(g.id)] !== `${g.home_goals ?? 0}-${g.away_goals ?? 0}`);
  const same = (x: number[], y: number[]) => [...x].sort().join() === [...y].sort().join();
  if (changed.length && (mid.pos !== last.pos || !same(mid.above, last.above))) {
    const mv = moveText(last, mid, nameOf, total);
    if (mv.passed.length || mv.passedBy.length) {
      const where = andList(changed.map((g) => `${g.home_name} ${g.home_goals ?? 0} x ${g.away_goals ?? 0} ${g.away_name}`));
      out.push({ key: key(`o:${changed.map((g) => `${g.id}=${g.home_goals ?? 0}-${g.away_goals ?? 0}`).join(",")}`), match_id: m.id, min, goal: null,
        text: `${changed.length > 1 ? "Gols em outros jogos" : "Gol em outro jogo"} (${where}): ${mv.text}`, state: mid });
    }
  }
  // 2) gol no jogo do Grêmio
  if (hg + ag > last.hg + last.ag) {
    const gs = isGremio(m.home_team) ? "home" : "away";
    const scored = (gs === "home" ? hg : ag) > (gs === "home" ? last.hg : last.ag);
    const mv = moveText(mid, now, nameOf, total);
    const txt = now.pos !== mid.pos || mv.passed.length || mv.passedBy.length ? `Com esse resultado, ${mv.text}`
      : scored ? `Com esse gol, o Grêmio chega a ${now.pts} pontos e segue em ${ord(now.pos)}.`
      : `Com esse resultado, o Grêmio segue em ${ord(now.pos)}, com ${now.pts} pontos.`;
    out.push({ key: key(`g${hg + ag}`), match_id: m.id, min, goal: hg + ag, text: txt, state: now });
  }
  // 3) fim de jogo
  if (cur.status === "FINISHED" && !hasFim) {
    const gs = isGremio(m.home_team) ? "home" : "away";
    const ours = gs === "home" ? hg : ag, theirs = gs === "home" ? ag : hg;
    const res = ours > theirs ? `com a vitória por ${ours} x ${theirs}` : ours === theirs ? `com o empate em ${ours} x ${theirs}` : `com a derrota por ${theirs} x ${ours}`;
    const others = games.some((x) => x.id !== m.id && isOn(x.status));
    const z = now.pos > total - 4 ? " (zona de rebaixamento)" : now.pos <= 7 ? " (G-7, zona da Libertadores)" : now.pos <= 13 ? " (zona da Sul-Americana)" : "";
    out.push({ key: key("fim"), match_id: m.id, min: "Fim", goal: null,
      text: `Fim de jogo: ${res}, o Grêmio fica com ${now.pts} pontos, em ${ord(now.pos)}${z}${others ? ", com outros jogos da rodada ainda em andamento" : ""}.`, state: now });
  }
  return out;
}

// ---------- 5c. Sorteio dos grupos (Libertadores) ----------
// A tabela "draws" guarda cada sorteio: data, potes, grupos montados, linha do tempo e lives sugeridas.
// Os potes e os grupos vêm da Wikipédia em inglês (atualizada em poucos minutos durante o sorteio), lida 1 vez por hora
// e, no dia do sorteio (de 3 h antes a 5 h depois), a cada minuto pelo modo ao vivo. Cada time novo num grupo vira um
// momento na linha do tempo; o Grêmio sorteado e o grupo do Grêmio completo viram notificação.
export type DrawTeam = { name: string; country: string | null; pot?: number | null; note?: string | null };
export type DrawPot = { pot: number; teams: DrawTeam[] };
export type DrawEvent = { at: string; kind: "inicio" | "time" | "grupo_gremio" | "fim" | "potes" | "horario"; text: string; team?: string; grp?: string; pot?: number | null; gremio?: boolean };
export type DrawLive = { id: string; title: string; channel: string; status: "live" | "upcoming"; starts_at?: string | null; thumb?: string | null };
export type Draw = {
  id: string; competition: string; season: number; stage: string; title: string; draw_at: string | null; draw_at_confirmed: boolean; place: string | null;
  status: "previsto" | "ao_vivo" | "encerrado"; pots_status: "projecao" | "oficial"; pots: DrawPot[]; groups: Record<string, DrawTeam[]>;
  events: DrawEvent[]; lives: DrawLive[]; lives_at: string | null; source: string | null; source_url: string | null; auto: boolean;
};
export type WikiDraw = { pots: DrawPot[] | null; groups: Record<string, DrawTeam[]> | null; when: { at: string; confirmed: boolean } | null };

const teamKey = (n: string) => normPt(n).replace(/[^a-z0-9]/g, "");
/** Times escritos como {{fbaicon|BRA}} [[SE Palmeiras|Palmeiras]] (ou com a bandeira depois do nome). */
export function wikiTeams(text: string): DrawTeam[] {
  const out: DrawTeam[] = [];
  const re = /\{\{\s*(?:fbaicon|flagicon|fbicon)\s*\|\s*([A-Z]{3})[^}]*\}\}\s*\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*\{\{\s*(?:fbaicon|flagicon|fbicon)\s*\|\s*([A-Z]{3})[^}]*\}\}/g;
  for (const m of text.matchAll(re)) {
    const name = (m[3] ?? m[2] ?? m[5] ?? m[4] ?? "").trim();
    if (name && !out.some((t) => teamKey(t.name) === teamKey(name))) out.push({ name, country: m[1] ?? m[6] ?? null });
  }
  return out;
}
/** Tabela com colunas "Pot 1..4" ou "Group A..H" e uma lista de times em cada coluna. */
function wikiColumns(text: string, head: RegExp): string[][] {
  const out: string[][] = [];
  for (const m of text.matchAll(new RegExp(head.source, "g"))) {
    const end = text.indexOf("\n|}", m.index);
    const cols = text.slice(m.index, end < 0 ? undefined : end).split(/\{\{\s*unbulleted list/i).slice(1);
    if (cols.length) out.push(cols);
  }
  return out;
}
/** Potes da fase de grupos: a primeira tabela com 4 potes cheios (as das fases prévias têm 2 potes). */
export function parseWikiPots(text: string): DrawPot[] | null {
  for (const cols of wikiColumns(text, /!\s*Pot 1\b/)) {
    if (cols.length < 4) continue;
    const pots = cols.slice(0, 4).map((c, i) => ({ pot: i + 1, teams: wikiTeams(c).map((t) => ({ ...t, pot: i + 1 })) }));
    if (pots.every((p) => p.teams.length >= 4)) return pots;
  }
  return null;
}
const GROUPS = "ABCDEFGH".split("");
/** Grupos sorteados: modelo de tabelas ("|Group A=" com name_XXX) ou seções "===Group A===" ou tabela "Group A..H". */
export function parseWikiGroups(text: string): Record<string, DrawTeam[]> | null {
  const out: Record<string, DrawTeam[]> = {};
  const parts = text.split(/\|\s*Group ([A-H])\s*=|^===\s*Group ([A-H])\s*===\s*$/m);
  for (let i = 1; i < parts.length; i += 3) {
    const g = parts[i] ?? parts[i + 1];
    let body = parts[i + 2] ?? "";
    if (!g) continue;
    const names = [...body.matchAll(/\|\s*name_[A-Za-z0-9]+\s*=\s*([^\n]+)/g)].map((m) => m[1]).join("\n");
    if (names) body = names;
    else { const cut = body.search(/\{\{\s*(Football box|#invoke)/i); if (cut >= 0) body = body.slice(0, cut); }
    const teams = wikiTeams(body);
    if (teams.length) out[g] = [...(out[g] ?? []), ...teams.filter((t) => !(out[g] ?? []).some((x) => teamKey(x.name) === teamKey(t.name)))].slice(0, 4);
  }
  if (!Object.keys(out).length) {
    const cols = wikiColumns(text, /!\s*Group A\b/)[0];
    cols?.slice(0, 8).forEach((c, i) => { const t = wikiTeams(c); if (t.length) out[GROUPS[i]] = t.slice(0, 4); });
  }
  return Object.keys(out).length ? out : null;
}
const MONTHS_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** "The draw for the group stage will be held on 17 March 2027, 20:00 PYT (UTC−3)" → horário em UTC. */
export function parseDrawWhen(text: string): { at: string; confirmed: boolean } | null {
  const m = text.match(/draw for the group stage (?:will be|was|is) (?:held|made|scheduled) (?:on )?(\d{1,2}) ([A-Za-z]+) (\d{4})(?:,?\s*(?:at )?(\d{1,2}):(\d{2}))?(?:[^(\n]{0,60}\(\[\[UTC[−-]0?(\d)(?::00)?)?/i);
  if (!m) return null;
  const mon = MONTHS_EN.indexOf(m[2].toLowerCase());
  if (mon < 0) return null;
  const off = m[6] ? Number(m[6]) : 3; // Paraguai e Brasília: UTC−3
  const hasTime = m[4] != null;
  const at = new Date(Date.UTC(Number(m[3]), mon, Number(m[1]), (hasTime ? Number(m[4]) : 20) + off, hasTime ? Number(m[5]) : 0));
  return { at: at.toISOString(), confirmed: hasTime };
}
export function parseWikiDraw(pages: string[]): WikiDraw {
  let pots: DrawPot[] | null = null, groups: Record<string, DrawTeam[]> | null = null, when: WikiDraw["when"] = null;
  for (const p of pages) { pots ??= parseWikiPots(p); when ??= parseDrawWhen(p); }
  // o modelo das tabelas (1º) é o mais rápido a ser preenchido; depois a página da fase de grupos e a principal
  for (const p of pages) { const g = parseWikiGroups(p); if (g && (!groups || count(g) > count(groups))) groups = g; }
  return { pots, groups, when };
}
const count = (g: Record<string, DrawTeam[]>) => Object.values(g).reduce((n, l) => n + l.length, 0);

const dayBr = (iso: string) => fmtBr(iso, { year: "numeric", month: "2-digit", day: "2-digit" });
const hourBr = (iso: string) => fmtBr(iso, { hour: "2-digit", minute: "2-digit" });
/** Junta o que veio da fonte com o que já estava guardado: devolve o que mudar no banco e os avisos. */
export function drawStep(d: Draw, w: WikiDraw, now: Date): { patch: Partial<Draw>; alerts: Alert[] } {
  const patch: Partial<Draw> = {}, alerts: Alert[] = [];
  const events = [...d.events];
  const at = now.toISOString();
  const url = `${APP_URL}/jogos?comp=${encodeURIComponent(d.competition)}&temporada=${d.season}`;
  const alert = (k: string, title: string, body: string) => alerts.push({ key: `sorteio:${d.id}:${k}`, kind: "jogo", title, body, url });
  // horário do sorteio
  if (w.when && (w.when.at !== d.draw_at || w.when.confirmed !== d.draw_at_confirmed) && (w.when.confirmed || !d.draw_at_confirmed)) {
    patch.draw_at = w.when.at; patch.draw_at_confirmed = w.when.confirmed;
    if (w.when.confirmed && !d.draw_at_confirmed) events.push({ at, kind: "horario", text: `Conmebol confirmou o sorteio para ${dayBr(w.when.at)}, às ${hourBr(w.when.at)} (Brasília).` });
  }
  const drawAt = patch.draw_at ?? d.draw_at;
  // potes
  let pots = d.pots;
  if (w.pots && JSON.stringify(w.pots) !== JSON.stringify(d.pots)) {
    pots = w.pots; patch.pots = w.pots;
    const g = w.pots.find((p) => p.teams.some((t) => isGremio(t.name)));
    if (d.pots_status !== "oficial") {
      patch.pots_status = "oficial";
      events.push({ at, kind: "potes", text: `Potes definidos pelo ranking da Conmebol${g ? `: o Grêmio está no Pote ${g.pot}` : ""}.`, pot: g?.pot ?? null, gremio: !!g });
      alert("potes", `Potes do sorteio da ${d.competition} definidos`, g ? `O Grêmio está no Pote ${g.pot}. Veja quem pode cair no grupo.` : "Veja os potes no app.");
    }
  }
  const potOf = (n: string) => pots.find((p) => p.teams.some((t) => teamKey(t.name) === teamKey(n)))?.pot ?? null;
  const countryOf = (n: string) => pots.flatMap((p) => p.teams).find((t) => teamKey(t.name) === teamKey(n))?.country ?? null;
  const t0 = drawAt ? Date.parse(drawAt) : null;
  // grupos (só a partir de 2 h antes do horário: antes disso seria palpite, não sorteio)
  let groups = d.groups;
  if (w.groups && t0 != null && now.getTime() >= t0 - 2 * 3600_000 && count(w.groups) >= count(d.groups)) {
    const next: Record<string, DrawTeam[]> = {};
    for (const g of GROUPS) if (w.groups[g]?.length) next[g] = w.groups[g].map((t) => ({ name: t.name, country: t.country ?? countryOf(t.name), pot: potOf(t.name) }))
      .sort((a, b) => (a.pot ?? 9) - (b.pot ?? 9));
    if (JSON.stringify(next) !== JSON.stringify(d.groups)) {
      // cada time que apareceu agora num grupo vira um momento da linha do tempo, na ordem dos potes
      const was = new Set(Object.entries(d.groups).flatMap(([g, l]) => l.map((t) => g + teamKey(t.name))));
      const added = Object.entries(next).flatMap(([g, l]) => l.filter((t) => !was.has(g + teamKey(t.name))).map((t) => ({ g, t })))
        .sort((a, b) => (a.t.pot ?? 9) - (b.t.pot ?? 9) || a.g.localeCompare(b.g));
      if (added.length && d.status === "previsto" && !events.some((e) => e.kind === "inicio")) events.push({ at, kind: "inicio", text: `Começou o sorteio dos grupos da ${d.competition} ${d.season}.` });
      for (const { g, t } of added) {
        const gre = isGremio(t.name);
        events.push({ at, kind: "time", grp: g, team: t.name, pot: t.pot ?? null, gremio: gre,
          text: gre ? `GRÊMIO NO GRUPO ${g}!` : `${t.name}${t.pot ? ` (Pote ${t.pot})` : ""} vai para o Grupo ${g}.` });
        if (gre) alert("gremio", `Grêmio no Grupo ${g} da ${d.competition}`, next[g].length > 1 ? `Até agora: ${next[g].map((x) => x.name).join(", ")}.` : "Acompanhe o resto do sorteio ao vivo no app.");
      }
      const gg = Object.entries(next).find(([, l]) => l.some((t) => isGremio(t.name)));
      if (gg && gg[1].length >= 4 && !events.some((e) => e.kind === "grupo_gremio")) {
        const rivals = gg[1].filter((t) => !isGremio(t.name)).map((t) => t.name);
        events.push({ at, kind: "grupo_gremio", grp: gg[0], gremio: true, text: `Grupo ${gg[0]} completo: Grêmio, ${rivals.join(", ")}.` });
        alert("grupo-gremio", `Grupo ${gg[0]} definido`, `Os rivais do Grêmio: ${rivals.join(", ")}.`);
      }
      groups = next; patch.groups = next;
    }
  }
  // situação
  let status = d.status;
  if (status === "previsto" && t0 != null && (now.getTime() >= t0 || count(groups) > 0)) {
    status = "ao_vivo";
    if (!events.some((e) => e.kind === "inicio")) events.push({ at, kind: "inicio", text: `Começou o sorteio dos grupos da ${d.competition} ${d.season}.` });
  }
  if (status === "ao_vivo" && (count(groups) >= 32 || (t0 != null && now.getTime() > t0 + 5 * 3600_000))) {
    status = "encerrado";
    events.push({ at, kind: "fim", text: count(groups) >= 32 ? "Fim do sorteio: os 8 grupos estão definidos." : "Sorteio encerrado." });
  }
  if (status !== d.status) patch.status = status;
  // avisos de horário: no dia (a partir das 9h) e 10 min antes
  if (t0 != null && d.status !== "encerrado") {
    const left = t0 - now.getTime();
    if (left > 10 * 60_000 && dayBr(drawAt!) === dayBr(at) && Number(fmtBr(at, { hour: "2-digit", hour12: false })) >= 9)
      alert("hoje", `Hoje tem sorteio da ${d.competition}`, `${d.draw_at_confirmed || patch.draw_at_confirmed ? `Às ${hourBr(drawAt!)}` : "À noite"}. Veja os potes, onde assistir e os grupos montando ao vivo no app.`);
    if (left <= 10 * 60_000 && left > -60 * 60_000) alert("inicio", `Vai começar o sorteio da ${d.competition}`, "Assista ao vivo e veja os grupos sendo montados no app.");
  }
  if (events.length !== d.events.length) patch.events = events;
  return { patch, alerts };
}

const WIKI = "https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json&formatversion=2&page=";
const WIKI_UA = { "user-agent": "G360App/1.0 (https://borgesvagnervbs-ux.github.io/APP-GREMIO)", accept: "application/json" };
async function wikiText(page: string): Promise<string> {
  try { return (await getJson<{ parse?: { wikitext?: string } }>(WIKI + encodeURIComponent(page), WIKI_UA, 12000)).parse?.wikitext ?? ""; }
  catch { return ""; }
}
export function drawPages(d: Pick<Draw, "competition" | "season">): string[] {
  const c = d.competition === "Sul-Americana" ? "Copa_Sudamericana" : "Copa_Libertadores";
  return [`Template:${d.season}_${c}_group_tables`, `${d.season}_${c}_group_stage`, `${d.season}_${c}`];
}
/** Lives sobre o sorteio no YouTube (busca custa 100 da cota: no máximo a cada 20 min, só no dia). */
async function drawLives(env: Env, d: Draw, now: Date): Promise<DrawLive[] | null> {
  if (!env.YOUTUBE_API_KEY) return null;
  if (d.lives_at && now.getTime() - Date.parse(d.lives_at) < 20 * 60_000) return null;
  const types = d.draw_at && now.getTime() < Date.parse(d.draw_at) ? ["upcoming", "live"] : ["live"];
  const out: DrawLive[] = [];
  for (const type of types) {
    const r = await getJson<{ items?: { id: { videoId?: string }; snippet?: { title?: string; channelTitle?: string; thumbnails?: Record<string, { url: string }> } }[] }>(
      `${YT}/search?part=snippet&type=video&eventType=${type}&maxResults=8&regionCode=BR&relevanceLanguage=pt&q=${encodeURIComponent(`sorteio ${d.competition} ${d.season}`)}&key=${env.YOUTUBE_API_KEY}`);
    for (const it of r.items ?? []) {
      const title = decodeEntities(it.snippet?.title ?? "");
      if (!it.id.videoId || !/sorteio|sorteo|draw/i.test(title) || !/libertadores|sul-?americana|sudamericana|conmebol/i.test(title)) continue;
      if (!out.some((x) => x.id === it.id.videoId))
        out.push({ id: it.id.videoId, title, channel: decodeEntities(it.snippet?.channelTitle ?? ""), status: type as DrawLive["status"], thumb: it.snippet?.thumbnails?.medium?.url ?? null });
    }
  }
  return out.slice(0, 8);
}
/** Atualiza os sorteios. "hora": 1 vez por hora (potes, horário). "aovivo": a cada minuto, só perto do sorteio. */
export async function collectDraws(env: Env, now: Date, mode: "hora" | "aovivo"): Promise<string> {
  const D = db(env);
  const list = await D.select<Draw>("draws", "select=*&auto=eq.true&status=neq.encerrado");
  const near = (d: Draw) => !!d.draw_at && now.getTime() > Date.parse(d.draw_at) - 3 * 3600_000 && now.getTime() < Date.parse(d.draw_at) + 5 * 3600_000;
  const todo = list.filter((d) => mode === "hora" || near(d));
  const out: string[] = [];
  for (const d of todo) {
    try {
      const pages = await Promise.all(drawPages(d).map(wikiText));
      const { patch, alerts } = drawStep(d, parseWikiDraw(pages), now);
      if (near(d) && d.status !== "encerrado") {
        const lives = await drawLives(env, d, now).catch(() => null);
        if (lives) { patch.lives = lives; patch.lives_at = now.toISOString(); }
      }
      if (Object.keys(patch).length) await D.patch("draws", `id=eq.${encodeURIComponent(d.id)}`, { ...patch, updated_at: now.toISOString() });
      await D.insertIgnore("alerts", alerts);
      const g = patch.groups ?? d.groups;
      out.push(`${d.id}: ${patch.status ?? d.status}, ${count(g)}/32 times${alerts.length ? `, ${alerts.length} aviso(s)` : ""}`);
    } catch (e) { out.push(`${d.id}: ERRO ${(e as Error).message}`); }
  }
  return out.join(" · ") || "nenhum sorteio perto";
}

// ---------- 6. Avisos de notícias, vídeos e lives ----------
/** Avisos para o que é novo: notícia/vídeo publicado há pouco, live que começou e lista de relacionados do Grêmio. */
export function itemAlerts(items: Item[], fresh: Set<string>, sources: Source[], now: Date, nextMatch: { id: number; kickoff_at: string } | null): Alert[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const out: Alert[] = [];
  for (const it of items) {
    const src = byId.get(it.source_id); const name = src?.name ?? it.source_id;
    const age = now.getTime() - Date.parse(it.published_at);
    if (it.kind === "live" && it.live_status === "live") {
      out.push({ key: `l:${it.id}`, kind: "live", source_id: it.source_id, title: `${name} está ao vivo`, body: it.title, url: `${APP_URL}/video/${it.yt_video_id ?? it.id.replace(/^v_/, "")}` });
      continue;
    }
    if (!fresh.has(it.id) || age > 3 * 3600_000) continue;
    if (it.kind === "noticia") {
      out.push({ key: `n:${it.id}`, kind: "noticia", source_id: it.source_id, title: name, body: it.title, url: it.url });
      if (nextMatch && /relacionad/i.test(it.title) && GREMIO_RE.test(it.title + " " + (src?.gremio_only ? "grêmio" : "")) &&
        Date.parse(nextMatch.kickoff_at) - now.getTime() < 36 * 3600_000) {
        out.push({ key: `m${nextMatch.id}:relacionados`, kind: "jogo", match_id: nextMatch.id, title: "Saiu a lista de relacionados", body: it.title, url: it.url });
      }
    } else if (it.kind === "video") {
      out.push({ key: `v:${it.id}`, kind: "video", source_id: it.source_id, title: `Novo vídeo · ${name}`, body: it.title, url: `${APP_URL}/video/${it.yt_video_id ?? it.id.replace(/^v_/, "")}` });
    }
  }
  return out;
}

// ---------- 7. Envio das notificações (Web Push e Expo) ----------
export type PushSub = {
  id: string; kind: "web" | "expo"; endpoint: string; p256dh: string | null; auth: string | null;
  sites: string[]; channels: string[]; opts: { noticias?: boolean; videos?: boolean; jogo?: boolean } | null;
};
type StoredAlert = Alert & { id: number; created_at: string };

/** Quais avisos vão para cada inscrito: jogo para todos que querem; notícias/vídeos só das fontes escolhidas. */
export function alertsFor(sub: PushSub, alerts: StoredAlert[]): StoredAlert[] {
  const o = sub.opts ?? {};
  return alerts.filter((a) => a.kind === "jogo" ? o.jogo !== false
    : a.kind === "noticia" ? o.noticias !== false && sub.sites.includes(a.source_id ?? "")
    : o.videos !== false && sub.channels.includes(a.source_id ?? ""));
}
/** Junta as mensagens: avisos do jogo saem um a um; muitas notícias/vídeos de uma vez viram um resumo só. */
export function messagesFor(list: StoredAlert[]): { title: string; body: string; url: string; tag: string }[] {
  const jogo = list.filter((a) => a.kind === "jogo"), rest = list.filter((a) => a.kind !== "jogo");
  const msgs = jogo.map((a) => ({ title: a.title, body: a.body ?? "", url: a.url ?? APP_URL, tag: a.key }));
  if (rest.length > 3) {
    msgs.push({ title: `${rest.length} novidades das suas fontes`, body: rest.slice(0, 4).map((a) => "• " + (a.body ?? a.title)).join("\n"), url: `${APP_URL}/inicio`, tag: "resumo" });
  } else msgs.push(...rest.map((a) => ({ title: a.title, body: a.body ?? "", url: a.url ?? APP_URL, tag: a.key })));
  return msgs;
}

const b64u = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ""; for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const ub64 = (s: string): Bytes => {
  const t = s.replace(/-/g, "+").replace(/_/g, "/"); const p = t + "=".repeat((4 - (t.length % 4)) % 4);
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
};
type Bytes = Uint8Array<ArrayBuffer>;
const cat = (...a: Uint8Array[]): Bytes => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const utf8 = (s: string): Bytes => new Uint8Array(new TextEncoder().encode(s));
async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}
/** Criptografa a mensagem para o navegador (RFC 8291, aes128gcm). */
export async function encryptPush(payload: Uint8Array, p256dh: string, auth: string, salt: Bytes = crypto.getRandomValues(new Uint8Array(16))) {
  const ua = ub64(p256dh), secret = ub64(auth);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(secret, shared, cat(utf8("WebPush: info\0"), ua, asPub), 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}
/** Assinatura VAPID (RFC 8292): prova para o serviço de push que a mensagem vem do nosso servidor. */
export async function vapidAuth(endpoint: string, jwk: JsonWebKey, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const head = b64u(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(utf8(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: APP_URL })));
  const key = await crypto.subtle.importKey("jwk", { ...jwk, key_ops: ["sign"], ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(`${head}.${body}`)));
  const pub = b64u(cat(new Uint8Array([4]), ub64(jwk.x!), ub64(jwk.y!)));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${pub}`;
}
async function sendOne(env: Env, sub: PushSub, msg: { title: string; body: string; url: string; tag: string }, urgent: boolean): Promise<"ok" | "gone" | string> {
  if (sub.kind === "expo") {
    const r = await fetch("https://exp.host/--/api/v2/push/send", { method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ to: sub.endpoint, title: msg.title, body: msg.body, data: { url: msg.url }, sound: "default", priority: urgent ? "high" : "default" }) });
    const j = await r.json().catch(() => ({})) as { data?: { status?: string; details?: { error?: string } } };
    if (j.data?.details?.error === "DeviceNotRegistered") return "gone";
    return r.ok && j.data?.status !== "error" ? "ok" : `expo ${r.status}`;
  }
  if (!env.VAPID_PRIVATE_JWK || !sub.p256dh || !sub.auth) return "sem chave";
  const body = await encryptPush(utf8(JSON.stringify(msg)), sub.p256dh, sub.auth);
  const r = await fetch(sub.endpoint, { method: "POST", body, headers: {
    authorization: await vapidAuth(sub.endpoint, JSON.parse(env.VAPID_PRIVATE_JWK)), "content-encoding": "aes128gcm",
    "content-type": "application/octet-stream", ttl: urgent ? "600" : "21600", urgency: urgent ? "high" : "normal", topic: msg.tag.replace(/[^\w-]/g, "").slice(0, 32) } });
  if (r.status === 404 || r.status === 410) return "gone";
  return r.ok ? "ok" : `HTTP ${r.status} ${(await r.text()).slice(0, 120)}`;
}
/** Envia os avisos pendentes. Cada aviso é "reservado" antes (sent_at), então duas execuções ao mesmo tempo não mandam em dobro. */
export async function sendPending(env: Env, now = new Date()): Promise<string> {
  const D = db(env);
  const since = new Date(now.getTime() - 2 * 3600_000).toISOString();
  const pend = await D.select<StoredAlert>("alerts", `select=id&sent_at=is.null&created_at=gte.${since}&order=id&limit=300`);
  if (!pend.length) return "nenhum aviso novo";
  const claimed = await D.claim<StoredAlert>("alerts", `id=in.(${pend.map((a) => a.id).join(",")})&sent_at=is.null`, { sent_at: now.toISOString() });
  if (!claimed.length) return "nenhum aviso novo";
  claimed.sort((a, b) => a.id - b.id);
  // a chave das notificações fica num segredo da função ou na tabela app_config (só o servidor lê)
  if (!env.VAPID_PRIVATE_JWK) {
    const c = await D.select<{ value: string }>("app_config", "select=value&key=eq.vapid_private_jwk").catch(() => []);
    if (c[0]) env = { ...env, VAPID_PRIVATE_JWK: c[0].value };
  }
  const subs = await D.select<PushSub>("push_subs", "select=id,kind,endpoint,p256dh,auth,sites,channels,opts&limit=5000");
  let sent = 0, gone = 0; const errs: string[] = [];
  await Promise.all(subs.map(async (sub) => {
    const msgs = messagesFor(alertsFor(sub, claimed));
    for (const msg of msgs) {
      try {
        const r = await sendOne(env, sub, msg, msg.tag.startsWith("m"));
        if (r === "ok") sent++;
        else if (r === "gone") { gone++; await D.del("push_subs", `id=eq.${encodeURIComponent(sub.id)}`); break; }
        else errs.push(r);
      } catch (e) { errs.push((e as Error).message); }
    }
  }));
  return `${claimed.length} avisos, ${sent} notificações enviadas${gone ? `, ${gone} inscrições vencidas removidas` : ""}${errs.length ? `, erros: ${errs.slice(0, 3).join(" | ")}` : ""}`;
}

// ---------- 8. Busca de outros sites e canais (pedida pelo app) ----------
export type Found = { tipo: "site" | "canal"; name: string; domain?: string; channel_id?: string; thumb?: string | null; subs?: number | null; detail?: string | null; exists_id?: string | null };

/** Fontes que aparecem no Google Notícias quando se busca "Grêmio + termo". */
export function sitesFromGoogle(xml: string, q: string): Found[] {
  const by = new Map<string, { name: string; n: number }>();
  for (const m of xml.matchAll(/<source url="([^"]+)">([^<]+)<\/source>/g)) {
    let host = ""; try { host = new URL(decodeEntities(m[1])).hostname.replace(/^www\./, ""); } catch { continue; }
    const cur = by.get(host) ?? { name: decodeEntities(m[2]).trim(), n: 0 }; cur.n++; by.set(host, cur);
  }
  const words = q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter((w) => w.length > 2);
  const score = (host: string, name: string) => {
    const hay = (host + " " + name).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return words.filter((w) => hay.includes(w)).length;
  };
  return [...by.entries()]
    .map(([domain, v]) => ({ tipo: "site" as const, name: v.name, domain, detail: `${domain} · ${v.n} notícia(s) recentes sobre o Grêmio`, s: score(domain, v.name), n: v.n }))
    .sort((a, b) => b.s - a.s || b.n - a.n).slice(0, 8)
    .map(({ s: _s, n: _n, ...f }) => f);
}
export function domainOf(q: string): string | null {
  const t = q.trim().toLowerCase();
  if (!/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/.*)?$/.test(t)) return null;
  try { return new URL(t.startsWith("http") ? t : "https://" + t).hostname.replace(/^www\./, ""); } catch { return null; }
}

async function searchSources(env: Env, tipo: "site" | "canal", q: string): Promise<Found[]> {
  const D = db(env);
  q = q.trim().slice(0, 80);
  if (q.length < 2) return [];
  const chave = `${tipo}:${q.toLowerCase()}`;
  const cached = await D.select<{ resultado: Found[]; criado_em: string }>("busca_cache", `select=resultado,criado_em&chave=eq.${encodeURIComponent(chave)}`);
  let found: Found[];
  if (cached[0] && Date.now() - Date.parse(cached[0].criado_em) < 7 * 86400_000) found = cached[0].resultado;
  else {
    found = tipo === "site" ? await searchSites(q) : await searchChannels(env, q);
    await D.upsert("busca_cache", [{ chave, resultado: found, criado_em: new Date().toISOString() }], "chave");
  }
  // marca o que já existe no app (para não criar a mesma fonte duas vezes)
  const all = await D.select<Source>("sources", "select=id,domain,yt_channel_id&active=eq.true");
  return found.map((f) => ({ ...f, exists_id: all.find((s) => (f.domain && s.domain === f.domain) || (f.channel_id && s.yt_channel_id === f.channel_id))?.id ?? null }));
}
async function searchSites(q: string): Promise<Found[]> {
  const out: Found[] = [];
  const dom = domainOf(q);
  if (dom) out.push({ tipo: "site", name: dom, domain: dom, detail: "endereço digitado" });
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`Grêmio ${dom ? "site:" + dom : q}`)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
  try { for (const f of sitesFromGoogle(await getText(url), q)) if (!out.some((o) => o.domain === f.domain)) out.push(f); }
  catch { /* Google fora do ar: devolve só o endereço digitado, se houver */ }
  return out.slice(0, 8);
}
/** Buscas novas de canal por dia (cada uma custa 100 unidades da cota do YouTube). */
export const SEARCH_LIMIT = 15;
async function searchChannels(env: Env, q: string): Promise<Found[]> {
  if (!env.YOUTUBE_API_KEY) return [];
  const D = db(env);
  const handle = q.match(/(?:youtube\.com\/)?@([\w.-]{3,})/i)?.[1];
  const direct = q.match(/youtube\.com\/channel\/(UC[\w-]{20,})/i)?.[1];
  let ids: string[] = [];
  if (direct) ids = [direct];
  else if (handle) {
    const r = await getJson<{ items?: { id: string }[] }>(`${YT}/channels?part=id&forHandle=${encodeURIComponent("@" + handle)}&key=${env.YOUTUBE_API_KEY}`);
    ids = (r.items ?? []).map((x) => x.id);
  }
  if (!ids.length) {
    // a busca custa 100 da cota diária de 10.000: limite de 15 buscas novas por dia (o resto vem do cache)
    const day = new Date(Date.now() - 86400_000).toISOString();
    const recent = await D.select<{ chave: string }>("busca_cache", `select=chave&chave=like.canal:*&criado_em=gte.${day}&limit=100`);
    if (recent.length >= SEARCH_LIMIT) throw new Error("Muitas buscas de canais hoje. Tente de novo amanhã, ou cole o link do canal (youtube.com/@nome).");
    const r = await getJson<{ items?: { id: { channelId?: string } }[] }>(
      `${YT}/search?part=snippet&type=channel&maxResults=8&regionCode=BR&relevanceLanguage=pt&q=${encodeURIComponent(q)}&key=${env.YOUTUBE_API_KEY}`);
    ids = (r.items ?? []).map((x) => x.id.channelId!).filter(Boolean);
  }
  if (!ids.length) return [];
  const r = await getJson<{ items?: { id: string; snippet?: { title?: string; customUrl?: string; thumbnails?: Record<string, { url: string }> }; statistics?: { subscriberCount?: string } }[] }>(
    `${YT}/channels?part=snippet,statistics&id=${ids.join(",")}&key=${env.YOUTUBE_API_KEY}`);
  const byId = new Map((r.items ?? []).map((c) => [c.id, c]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((c) => ({
    tipo: "canal" as const, name: c!.snippet?.title ?? c!.id, channel_id: c!.id, detail: c!.snippet?.customUrl ?? null,
    thumb: c!.snippet?.thumbnails?.default?.url ?? null, subs: c!.statistics?.subscriberCount ? Number(c!.statistics.subscriberCount) : null }));
}

/** Cadastra a fonte escolhida na busca (se ainda não existir) e já busca as novidades dela. */
async function addSource(env: Env, f: Found): Promise<Source> {
  const D = db(env);
  const all = await D.select<Source>("sources", "select=*");
  const same = all.find((s) => (f.domain && s.domain === f.domain) || (f.channel_id && s.yt_channel_id === f.channel_id));
  if (same) {
    if (!same.active) await D.patchSource(same.id, { active: true });
    return { ...same, active: true };
  }
  if (all.filter((s) => (s as Source & { custom?: boolean }).custom).length >= 150) throw new Error("O app atingiu o limite de fontes extras.");
  let src: Source & { custom: boolean };
  if (f.tipo === "site") {
    const domain = domainOf(f.domain ?? "");
    if (!domain) throw new Error("Endereço de site inválido.");
    src = { id: "s_" + stableId(domain).slice(0, 10), kind: "site", name: (f.name || domain).slice(0, 60), rank: 1000, active: true, domain, feed_url: null,
      yt_query: null, yt_channel_id: null, yt_subscribers: null, gremio_only: false, custom: true };
  } else {
    if (!env.YOUTUBE_API_KEY || !/^UC[\w-]{20,}$/.test(f.channel_id ?? "")) throw new Error("Canal inválido.");
    const r = await getJson<{ items?: { id: string; snippet?: { title?: string }; statistics?: { subscriberCount?: string } }[] }>(
      `${YT}/channels?part=snippet,statistics&id=${f.channel_id}&key=${env.YOUTUBE_API_KEY}`);
    const c = r.items?.[0]; if (!c) throw new Error("Canal não encontrado no YouTube.");
    src = { id: "y_" + stableId(c.id).slice(0, 10), kind: "canal", name: (c.snippet?.title ?? f.name).slice(0, 60), rank: 1000, active: true, domain: null, feed_url: null,
      yt_query: null, yt_channel_id: c.id, yt_subscribers: c.statistics?.subscriberCount ? Number(c.statistics.subscriberCount) : null, gremio_only: false, custom: true };
  }
  await D.upsert("sources", [src]);
  // primeira coleta na hora, para o usuário já ver algo
  const rep: Report = { sites: {}, canais: {}, jogos: "", limpeza: "", avisos: [] };
  await (src.kind === "site" ? collectSites(env, [src], rep, 0) : collectChannels(env, [src], rep, false)).catch(() => {});
  return src;
}

/** Guarda (ou atualiza) quem quer receber notificações, com as fontes escolhidas. */
async function subscribe(env: Env, b: { endpoint?: string; keys?: { p256dh?: string; auth?: string }; expo_token?: string; sites?: string[]; channels?: string[]; opts?: PushSub["opts"] }) {
  const kind = b.expo_token ? "expo" : "web";
  const endpoint = b.expo_token ?? b.endpoint ?? "";
  if (kind === "web" && (!/^https:\/\//.test(endpoint) || !b.keys?.p256dh || !b.keys?.auth)) throw new Error("Inscrição inválida.");
  if (kind === "expo" && !/^Expo(nent)?PushToken\[/.test(endpoint)) throw new Error("Token inválido.");
  const clean = (l?: string[]) => (Array.isArray(l) ? l.filter((x) => typeof x === "string").slice(0, 20) : []);
  const o = b.opts ?? {};
  await db(env).upsert("push_subs", [{ id: stableId(endpoint), kind, endpoint, p256dh: b.keys?.p256dh ?? null, auth: b.keys?.auth ?? null,
    sites: clean(b.sites), channels: clean(b.channels), opts: { noticias: o.noticias !== false, videos: o.videos !== false, jogo: o.jogo !== false },
    updated_at: new Date().toISOString() }]);
}

// ---------- Limpeza ----------
// Apaga o que tem mais de 30 dias, mas guarda sempre os 20 mais recentes de cada site/canal
// (se um portal ficar sem novidade, ainda aparece a última notícia dele sobre o Grêmio).
// Notícias com mais de 1 ano saem sempre (ex.: as de 2018 do RSS antigo do ge).
export function oldItemIds(rows: { id: string; source_id: string; kind: string; published_at: string }[], now: Date, keep = 20): string[] {
  const month = now.getTime() - 30 * 86400_000, year = now.getTime() - 365 * 86400_000;
  const seen = new Map<string, number>(), out: string[] = [];
  for (const r of [...rows].sort((a, b) => b.published_at.localeCompare(a.published_at))) {
    const k = r.source_id + "|" + r.kind, n = (seen.get(k) ?? 0) + 1; seen.set(k, n);
    const t = Date.parse(r.published_at);
    if (t < year || (t < month && n > keep)) out.push(r.id);
  }
  return out;
}
async function cleanOld(env: Env, now: Date): Promise<string> {
  const D = db(env);
  const rows = await D.select<{ id: string; source_id: string; kind: string; published_at: string }>("items", "select=id,source_id,kind,published_at&limit=20000");
  const ids = oldItemIds(rows, now);
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100).map((x) => `"${x.replace(/"/g, "")}"`).join(",");
    await D.del("items", `id=in.(${encodeURIComponent(part)})`);
  }
  return `ok (${ids.length} apagados)`;
}

// ---------------------------------------------------------------------
// Entrada da função
// ---------------------------------------------------------------------
/** Confere no YouTube as lives marcadas como "ao vivo" ou "agendada" (1 unidade de cota a cada 50).
 *  Live que acabou vira vídeo; live que saiu do ar (apagada, privada) sai do app. */
export async function refreshLives(env: Env, now = new Date()): Promise<string> {
  if (!env.YOUTUBE_API_KEY) return "sem chave do YouTube";
  const D = db(env);
  const rows = await D.select<{ id: string; yt_video_id: string | null; live_status: string; live_starts_at: string | null }>("items",
    "select=id,yt_video_id,live_status,live_starts_at&kind=eq.live&live_status=in.(live,upcoming)&order=live_starts_at.desc.nullslast&limit=150");
  const list = rows.filter((r) => r.yt_video_id);
  let gone = 0, ended = 0;
  for (let i = 0; i < list.length; i += 50) {
    const part = list.slice(i, i + 50);
    const r = await getJson<{ items?: YtVideo[] }>(`${YT}/videos?part=snippet,liveStreamingDetails&id=${part.map((x) => x.yt_video_id).join(",")}&key=${env.YOUTUBE_API_KEY}`);
    const got = new Map((r.items ?? []).map((v) => [v.id, v]));
    for (const row of part) {
      const c = liveCheck(got.get(row.yt_video_id!));
      if (c === "apagar") { gone++; await D.del("items", `id=eq.${encodeURIComponent(row.id)}`); continue; }
      if (c.live_status === row.live_status && c.live_starts_at === row.live_starts_at) continue;
      if (c.kind === "video") ended++;
      await D.patch("items", `id=eq.${encodeURIComponent(row.id)}`, { ...c, updated_at: now.toISOString() });
    }
  }
  return `${list.length} lives conferidas, ${ended} acabaram, ${gone} saíram do ar`;
}

export async function run(env: Env, now = new Date(), opts: { force?: boolean; pauseMs?: number } = {}): Promise<Report> {
  const rep: Report = { sites: {}, canais: {}, jogos: "não rodou nesta vez", limpeza: "não rodou nesta vez", avisos: [] };
  const hourly = opts.force || now.getUTCMinutes() < 10;                       // 1 vez por hora
  const daily = opts.force || (now.getUTCHours() === 9 && now.getUTCMinutes() < 10); // 1 vez por dia (6h em Brasília)
  const sources = await db(env).sources();
  const acc: Acc = { items: [], fresh: new Set() };
  const t0 = Date.now(); const since = new Date(t0 - 5000).toISOString();
  await Promise.all([
    collectSites(env, sources, rep, opts.pauseMs ?? 1200, acc),
    collectChannels(env, sources, rep, daily, acc, hourly),
    (hourly ? collectMatches(env, rep, now).catch((e) => { rep.jogos = "ERRO: " + (e as Error).message; }) : Promise.resolve())
      .then(() => collectStandings(env, rep, now)),
  ]);
  rep.avisos.push(`Coleta em ${Math.round((Date.now() - t0) / 1000)} s`);
  rep.avisos.push("Lives: " + await refreshLives(env, now).catch((e) => "ERRO " + (e as Error).message));
  if (hourly) { await cleanOld(env, now).then((r) => rep.limpeza = r, (e) => rep.limpeza = "ERRO: " + e.message); }
  if (hourly) rep.avisos.push("Sorteios: " + await collectDraws(env, now, "hora").catch((e) => "ERRO " + (e as Error).message));
  // avisos (notificações) do que é novo
  try {
    const next = await db(env).select<{ id: number; kickoff_at: string }>("matches",
      `select=id,kickoff_at&kickoff_at=gte.${now.toISOString()}&status=not.in.(FINISHED,POSTPONED,CANCELLED)&order=kickoff_at&limit=1`);
    acc.fresh = await freshSince(env, since);
    await db(env).insertIgnore("alerts", itemAlerts(acc.items, acc.fresh, sources, now, next[0] ?? null));
    rep.avisos.push("Notificações: " + await sendPending(env, now));
  } catch (e) { rep.avisos.push("Notificações: ERRO " + (e as Error).message); }
  return rep;
}

// deno-lint-ignore no-explicit-any
const D = (globalThis as any).Deno;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type", "access-control-allow-methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { ...CORS, "content-type": "application/json; charset=utf-8" } });

/** Pedidos que o app pode fazer (sem a senha do coletor): buscar e adicionar fontes, ligar/desligar notificações. */
export async function publicAction(env: Env, acao: string, req: Request): Promise<Response> {
  const u = new URL(req.url);
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  if (acao === "buscar") {
    const tipo = (u.searchParams.get("tipo") ?? body.tipo) === "canal" ? "canal" : "site";
    return json({ resultados: await searchSources(env, tipo, String(u.searchParams.get("q") ?? body.q ?? "")) });
  }
  if (acao === "adicionar") return json({ fonte: await addSource(env, body as Found) });
  if (acao === "inscrever") { await subscribe(env, body); return json({ ok: true }); }
  if (acao === "desinscrever") {
    const ep = String(body.endpoint ?? body.expo_token ?? "");
    if (ep) await db(env).del("push_subs", `id=eq.${stableId(ep)}`);
    return json({ ok: true });
  }
  return json({ erro: "ação desconhecida" }, 404);
}

if (D?.serve) {
  D.serve(async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
    const env = D.env.toObject() as Env;
    const u = new URL(req.url);
    const acao = u.searchParams.get("acao");
    try {
      if (acao) return await publicAction(env, acao, req);
      // sem a senha configurada, ninguém consegue disparar o coletor (protege a cota do YouTube)
      if (!env.COLETOR_SECRET || req.headers.get("x-coletor-secret") !== env.COLETOR_SECRET) return json({ erro: "não autorizado" }, 401);
      if (u.searchParams.get("aovivo") === "1") return json(await runLive(env, new Date()));
      return json(await run(env, new Date(), { force: u.searchParams.get("tudo") === "1" }));
    } catch (e) {
      return json({ erro: (e as Error).message }, 500);
    }
  });
}
