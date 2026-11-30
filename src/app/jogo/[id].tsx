// Tela do jogo: antes (ficha e escalações), AO VIVO (lance a lance, atualiza a cada 30 s, e narrações
// dos canais do torcedor) e depois (resumo com gols, cartões, substituições e escalações).
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { YouTubePlayer } from "../../components/player";
import { Empty, Header, Loading, MatchCard, s, Section, useLoad } from "../../components/ui";
import { cityPt, FINISHED, getLives, getMatch, isLiveMatch, nearKickoff, sourceIcon, ytId, type Item, type Lineup, type Match, type MatchEvent, type Player } from "../../lib/data";
import { useSession } from "../../lib/session";
import { useSources } from "../../lib/sources";
import { useTheme } from "../../lib/theme";

const GOALS: MatchEvent["type"][] = ["gol", "penalti", "contra"];
const PERIOD_TXT: Partial<Record<MatchEvent["type"], string>> = {
  inicio: "Começou o jogo", intervalo: "Fim do 1º tempo", segundo_tempo: "Começou o 2º tempo",
  fim_tempo: "Fim do tempo normal", prorrogacao: "Começou a prorrogação", penaltis: "Disputa de pênaltis",
};

export default function Jogo() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { prefs } = useSession();
  const { byId } = useSources();
  const channels = prefs?.channels ?? [];
  const [fast, setFast] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const { data, loading, error, reload } = useLoad<{ m: Match | null; lives: Item[] }>(async () => {
    const [m, lives] = await Promise.all([getMatch(Number(id)), getLives(channels).catch(() => [] as Item[])]);
    if (m) m.live = m.details?.live ?? null;
    setFast(nearKickoff(m));
    return { m, lives: lives.filter((l) => l.live_status === "live") };
  }, [id, channels.join()], { m: null, lives: [] }, fast ? 30_000 : 5 * 60_000);
  const m = data.m;
  const back = () => (router.canGoBack() ? router.back() : router.replace("/jogos"));
  const close = <Pressable onPress={back} accessibilityRole="button" style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 8, backgroundColor: "#fff" }}>
    <Text style={{ color: "#000", fontSize: 15, fontWeight: "600" }}>Voltar</Text></Pressable>;

  if (!m) return <View style={{ flex: 1, backgroundColor: t.bg }}><Header title="Jogo" right={close} />
    {loading ? <Loading /> : <Loading error={error ?? "Jogo não encontrado"} onRetry={reload} />}</View>;

  const live = isLiveMatch(m), done = FINISHED.includes(m.status);
  const d = m.details;
  const team = (side: "home" | "away" | null) => (side === "home" ? m.home_team : side === "away" ? m.away_team : "");
  const ev = d?.events ?? [];
  const goals = ev.filter((e) => GOALS.includes(e.type));
  const cards = ev.filter((e) => e.type === "amarelo" || e.type === "vermelho");
  const subs = ev.filter((e) => e.type === "sub");
  const info = (label: string, value: string | null | undefined) => value ? (
    <View style={[s.row, { justifyContent: "space-between", gap: 12, paddingVertical: 8, borderTopWidth: 1, borderTopColor: t.line }]}>
      <Text style={{ color: t.muted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: t.fg, fontSize: 14, fontWeight: "600", flexShrink: 1, textAlign: "right" }}>{value}</Text>
    </View>) : null;
  const card = (children: React.ReactNode) => <View style={[s.card, { backgroundColor: t.surface, borderColor: t.line, padding: 12 }]}>{children}</View>;
  const hasLineups = !!(d?.lineups?.home || d?.lineups?.away);

  // narrações: lives dos canais que o torcedor segue que estão no ar agora
  const narr = data.lives;
  const narration = (live || nearKickoff(m)) ? <>
    <Section title="Narrações ao vivo" note="dos seus canais" />
    {narr.length ? narr.map((l) => {
      const on = playing === ytId(l);
      return (
        <Pressable key={l.id} onPress={() => setPlaying(on ? null : ytId(l))} accessibilityRole="button" accessibilityLabel={`${on ? "Parar" : "Ouvir"} ${byId[l.source_id]?.name ?? ""}`}
          style={[s.card, s.row, { backgroundColor: t.surface, borderColor: on ? t.blue : t.line, borderWidth: on ? 2 : 1, padding: 12, gap: 10 }]}>
          {sourceIcon(l.source_id) ? <Image source={sourceIcon(l.source_id)!} style={{ width: 28, height: 28, borderRadius: 14 }} /> : null}
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.blue, fontWeight: "700", fontSize: 12 }}>{byId[l.source_id]?.name ?? "Canal"}</Text>
            <Text style={{ color: t.fg, fontWeight: "600" }} numberOfLines={2}>{l.title}</Text>
          </View>
          <Text style={{ color: on ? t.blueInk : t.fg, backgroundColor: on ? t.blue : t.chip, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, fontWeight: "700", overflow: "hidden" }}>{on ? "Parar" : "Ouvir"}</Text>
        </Pressable>);
    }) : <Empty>Nenhum dos seus canais está ao vivo agora. Quando algum começar a transmitir, ele aparece aqui.</Empty>}
    <Text style={{ color: t.muted, fontSize: 12 }}>O YouTube não permite tocar só o som de uma live: o vídeo fica pequeno no alto da tela enquanto você acompanha os lances aqui embaixo.</Text>
  </> : null;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Header title={live ? "Ao vivo" : done ? "Resumo do jogo" : "Pré-jogo"} subtitle={`${m.competition}${m.round ? ` · ${m.round}` : ""}`} right={close} />
      {playing ? <View style={[s.wrap, { paddingTop: 10, gap: 6 }]}>
        <View style={{ width: "100%", maxWidth: 360, alignSelf: "center" }}><YouTubePlayer id={playing} /></View>
        <Pressable onPress={() => setPlaying(null)} style={{ alignSelf: "center", paddingVertical: 4 }}><Text style={{ color: t.blue, fontWeight: "700" }}>Fechar narração</Text></Pressable>
      </View> : null}
      <ScrollView contentContainerStyle={[s.wrap, { gap: 10, paddingVertical: 14, paddingBottom: 40 }]}>
        <MatchCard m={m} />

        {live ? <>
          <Section title="Lance a lance" note="atualiza sozinho a cada 30 s" />
          {card(ev.length ? [...ev].reverse().map((e, i) => <EventRow key={i} e={e} team={team(e.side)} />) : <Text style={{ color: t.muted }}>Os lances aparecem aqui assim que acontecem.</Text>)}
          {narration}
        </> : null}

        {!live ? card(<>
          <Text style={[s.h3, { color: t.fg, marginBottom: 4 }]}>Ficha do jogo</Text>
          {info("Estádio", m.venue)}{info("Cidade", cityPt(m.city))}{info("Árbitro", m.referee ?? "Não informado")}
          {info("Público", d?.attendance ? d.attendance.toLocaleString("pt-BR") + " pessoas" : null)}
        </>) : null}

        {!live && !done ? <>
          {narration}
          {!hasLineups ? <Empty>As escalações aparecem aqui cerca de 1 hora antes do jogo.</Empty> : null}
        </> : null}

        {done ? (!d ? <Empty>O resumo deste jogo ainda está sendo preparado. Volte em alguns minutos.</Empty> : <>
          <Section title="Gols" />
          {card(goals.length ? goals.map((g, i) => <EventRow key={i} e={g} team={team(g.side)} />) : <Text style={{ color: t.muted }}>Sem gols.</Text>)}

          {cards.length ? <><Section title="Cartões" />{card(cards.map((c, i) => <EventRow key={i} e={c} team={team(c.side)} />))}</> : null}

          {subs.length ? <><Section title="Substituições" />{card(subs.map((c, i) => <EventRow key={i} e={c} team={team(c.side)} />))}</> : null}
        </>) : null}

        {hasLineups ? <>
          <Section title="Escalações" />
          <LineupCard l={d!.lineups.home} name={m.home_team} />
          <LineupCard l={d!.lineups.away} name={m.away_team} />
        </> : null}
        <Text style={{ color: t.muted, fontSize: 11, marginTop: 8 }}>Dados: ESPN e football-data.org.</Text>
      </ScrollView>
    </View>
  );
}

function Badge({ text, dark }: { text: string; dark?: boolean }) {
  const t = useTheme();
  return <Text style={{ fontSize: 10, fontWeight: "800", paddingHorizontal: 5, paddingVertical: 1, borderRadius: 3, overflow: "hidden",
    backgroundColor: dark ? "#000" : t.chip, color: dark ? "#fff" : t.fg, borderWidth: 1, borderColor: dark ? "#000" : t.line }}>{text}</Text>;
}

function EventRow({ e, team }: { e: MatchEvent; team: string }) {
  const t = useTheme();
  const period = PERIOD_TXT[e.type];
  if (period) return (
    <View style={[s.row, { gap: 10, paddingVertical: 7 }]}>
      <Text style={{ width: 52, color: t.muted, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{e.min}</Text>
      <Text style={{ width: 22, textAlign: "center", color: t.fg }}>⏱</Text>
      <Text style={{ flex: 1, color: t.fg, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5, fontSize: 13 }}>{period}</Text>
    </View>);
  const icon = ({ gol: "⚽", penalti: "⚽", contra: "⚽", penalti_perdido: "✕", amarelo: "", vermelho: "", sub: "⇄" } as Record<string, string>)[e.type] ?? "";
  const extra = e.type === "gol" && e.other ? `assistência: ${e.other}` : e.type === "penalti" ? "de pênalti" : e.type === "contra" ? "gol contra"
    : e.type === "sub" ? `saiu ${e.other ?? "?"}` : null;
  return (
    <View style={[s.row, { gap: 10, paddingVertical: 7 }]}>
      <Text style={{ width: 52, color: t.blue, fontWeight: "800", fontVariant: ["tabular-nums"] }}>{e.min}</Text>
      {e.type === "amarelo" ? <Badge text="CA" /> : e.type === "vermelho" ? <Badge text="CV" dark /> : <Text style={{ width: 22, textAlign: "center", color: t.fg }}>{icon}</Text>}
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.fg, fontWeight: "600" }}>{e.type === "sub" ? `Entrou ${e.player}` : e.player}</Text>
        <Text style={{ color: t.muted, fontSize: 12 }}>{team}{extra ? ` · ${extra}` : ""}</Text>
      </View>
    </View>
  );
}

function PlayerRow({ p }: { p: Player }) {
  const t = useTheme();
  return (
    <View style={[s.row, { gap: 8, paddingVertical: 5 }]}>
      <Text style={{ width: 24, textAlign: "right", color: t.muted, fontVariant: ["tabular-nums"] }}>{p.n ?? ""}</Text>
      <Text style={{ width: 32, color: t.muted, fontSize: 11, fontWeight: "700" }}>{p.pos === "SUB" ? "" : p.pos}</Text>
      <Text style={{ flex: 1, color: t.fg }} numberOfLines={1}>{p.name}</Text>
      {p.goals ? <Text style={{ color: t.fg }}>{"⚽".repeat(p.goals)}</Text> : null}
      {p.card === "amarelo" ? <Badge text="CA" /> : p.card === "vermelho" ? <Badge text="CV" dark /> : null}
      {p.out ? <Text style={{ color: t.muted, fontSize: 12 }}>⇣ {p.out}</Text> : null}
      {p.in ? <Text style={{ color: t.blue, fontSize: 12, fontWeight: "700" }}>⇡ {p.in}</Text> : null}
    </View>
  );
}

function LineupCard({ l, name }: { l: Lineup | null; name: string }) {
  const t = useTheme();
  if (!l) return <Empty>Escalação de {name} não disponível.</Empty>;
  const used = l.bench.filter((p) => p.in), unused = l.bench.filter((p) => !p.in);
  return (
    <View style={[s.card, { backgroundColor: t.surface, borderColor: t.line, padding: 12 }]}>
      <View style={[s.row, { justifyContent: "space-between", marginBottom: 6 }]}>
        <Text style={[s.h3, { color: t.fg }]}>{name}</Text>
        {l.formation ? <Text style={{ color: t.blue, fontWeight: "700" }}>{l.formation}</Text> : null}
      </View>
      {l.starters.map((p, i) => <PlayerRow key={i} p={p} />)}
      {used.length ? <><Text style={{ color: t.muted, fontSize: 12, marginTop: 8, marginBottom: 2, textTransform: "uppercase", letterSpacing: 1 }}>Entraram</Text>
        {used.map((p, i) => <PlayerRow key={i} p={p} />)}</> : null}
      {unused.length ? <Text style={{ color: t.muted, fontSize: 12, marginTop: 8 }}>No banco: {unused.map((p) => p.name).join(", ")}</Text> : null}
    </View>
  );
}
