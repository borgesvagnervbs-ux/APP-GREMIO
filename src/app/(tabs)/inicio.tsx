import { router } from "expo-router";
import { Pressable, Text, View } from "react-native";
import { HeaderActions, Scroll } from "../../components/screen";
import { CompLogo, Empty, Header, ItemCard, LiveBanner, Loading, MatchCard, s, Section, StandingsTable, useLoad } from "../../components/ui";
import { useState } from "react";
import { DrawBanner } from "../../components/sorteio";
import { getDraws, getLives, getMatches, getNews, getStandings, getVideos, isLiveMatch, within24h, latestPerSource, nearKickoff, nextMatch, drawIsNear, seasonOf, standingSeason, type Draw, type Item, type Match, type Standing } from "../../lib/data";
import { useSession } from "../../lib/session";
import { useSources } from "../../lib/sources";
import { useTheme } from "../../lib/theme";

type Home = { news: Item[]; videos: Item[]; lives: Item[]; matches: Match[]; table: Standing[]; draws: Draw[] };

/** Se uma parte falhar, as outras continuam aparecendo. */
async function safe<T>(p: Promise<T>, fallback: T, errs: string[]): Promise<T> {
  try { return await p; } catch (e) { errs.push((e as Error).message); return fallback; }
}

export default function Inicio() {
  const t = useTheme();
  const { name, prefs } = useSession();
  const { byId } = useSources();
  const sites = prefs?.sites ?? [], channels = prefs?.channels ?? [];
  // perto do jogo e durante ele, a tela se atualiza a cada 30 segundos (placar e card do próximo jogo)
  const [fast, setFast] = useState(false);
  const { data, loading, refreshing, error, reload } = useLoad<Home>(async () => {
    const errs: string[] = [];
    // A notícia mais recente do Grêmio em cada um dos 5 sites, e o vídeo mais recente em cada um dos 5 canais
    // (vídeo só vale como sugestão por 24 horas; depois disso sai do Início, mesmo sendo o mais recente do canal).
    const [news, videos, lives, matches, table, draws] = await Promise.all([
      safe(getNews(sites, 400), [], errs), safe(getVideos(channels, 400), [], errs), safe(getLives(channels), [], errs),
      safe(getMatches(), [], errs), safe(getStandings(), [], errs), getDraws()]);
    if (errs.length === 5) throw new Error(errs[0]);
    setFast(nearKickoff(nextMatch(matches)) || draws.some((d) => drawIsNear(d)));
    return { news: latestPerSource(news), videos: latestPerSource(videos.filter((v) => within24h(v))), lives, matches, table, draws };
  }, [sites.join(), channels.join()], { news: [], videos: [], lives: [], matches: [], table: [], draws: [] }, fast ? 30_000 : 5 * 60_000);

  const live = data.lives.find((l) => l.live_status === "live") ?? data.lives[0];
  const next = nextMatch(data.matches);
  const first = !data.news.length && !data.videos.length;

  /** Tabela do campeonato do próximo jogo: no Brasileirão, 2 times acima e 2 abaixo do Grêmio; nos outros, o grupo do Grêmio. */
  const table = () => {
    if (!next) return null;
    const rows = data.table.filter((r) => r.competition === next.competition && standingSeason(r) === seasonOf(next.kickoff_at));
    const me = rows.find((r) => r.is_gremio);
    if (!me) return null;
    const br = next.competition === "Brasileirão";
    const list = br ? rows.filter((r) => Math.abs(r.position - me.position) <= 2) : rows.filter((r) => (r.grp ?? "") === (me.grp ?? ""));
    const label = br || next.competition === "Gauchão" ? "Tabela" : "Classificação";
    return <>
      <View style={[s.row, { justifyContent: "space-between", alignItems: "center", marginTop: 22, marginBottom: 10 }]}>
        <View style={[s.row, { gap: 8, flexShrink: 1 }]}>
          <CompLogo name={next.competition} size={22} />
          <Text style={[s.h2, { color: t.fg, flexShrink: 1 }]} numberOfLines={1}>{label} · {next.competition}</Text>
        </View>
        {!br && me.grp ? <Text style={{ color: t.muted, fontSize: 12 }}>{me.grp}</Text> : null}
      </View>
      <StandingsTable rows={list} zones={br} total={br ? rows.length : undefined} />
      <Pressable onPress={() => router.navigate({ pathname: "/jogos", params: { comp: next.competition, temporada: String(seasonOf(next.kickoff_at)) } })} style={{ paddingVertical: 10, alignItems: "center" }}>
        <Text style={{ color: t.blue, fontWeight: "600" }}>Ver tabela completa</Text>
      </Pressable>
    </>;
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Header title={`Olá, ${name || "torcedor"}`} subtitle="As últimas do Tricolor" right={<HeaderActions />} />
      {loading && first ? <Loading /> : error && first ? <Loading error={error} onRetry={reload} /> :
        <Scroll refreshing={refreshing} onRefresh={reload}>
          {live ? <LiveBanner item={live} src={byId[live.source_id]} onPress={() => router.navigate({ pathname: "/videos", params: { aba: "lives" } })} /> : null}
          {data.draws.map((d) => <DrawBanner key={d.id} d={d} />)}
          {next ? <><Section title={isLiveMatch(next) ? "Jogo ao vivo" : "Próximo jogo"} /><MatchCard m={next} highlight onPress={() => router.push(`/jogo/${next.id}`)} /></> : null}
          {table()}

          <Section title="Notícias" note="a mais recente de cada site" />
          {data.news.map((it) => <ItemCard key={it.id} item={it} src={byId[it.source_id]} />)}
          {!data.news.length ? <Empty>Seus sites ainda não publicaram notícias do Grêmio. Você pode trocar os sites em Conta.</Empty> : null}
          <Pressable onPress={() => router.navigate("/noticias")} style={{ paddingVertical: 10, alignItems: "center" }}>
            <Text style={{ color: t.blue, fontWeight: "600" }}>Ver todas as notícias</Text>
          </Pressable>

          <Section title="Vídeos" note="das últimas 24 horas" />
          {data.videos.map((it) => <ItemCard key={it.id} item={it} src={byId[it.source_id]} />)}
          {!data.videos.length ? <Empty>Nenhum vídeo novo do Grêmio nos seus canais nas últimas 24 horas.</Empty> : null}
          <Pressable onPress={() => router.navigate("/videos")} style={{ paddingVertical: 10, alignItems: "center" }}>
            <Text style={{ color: t.blue, fontWeight: "600" }}>Ver todos os vídeos</Text>
          </Pressable>
        </Scroll>}
    </View>
  );
}
