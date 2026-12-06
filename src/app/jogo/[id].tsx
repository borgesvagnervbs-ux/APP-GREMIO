// Tela do jogo: antes (ficha e escalações), AO VIVO (estatísticas e lance a lance, atualiza a cada 10 s, e narrações
// dos canais do torcedor) e depois (resumo com gols, cartões, substituições e escalações).
import { router, useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { YouTubePlayer } from "../../components/player";
import { Empty, Header, Loading, MatchCard, s, Section, useLoad } from "../../components/ui";
import { cityPt, FINISHED, narratesMatch, getLives, getMatch, isLiveMatch, nearKickoff, sourceIcon, withNotes, ytId, type Item, type Lineup, type Match, type MatchEvent, type MatchNote, type Player, type TeamStats, type TimelineItem } from "../../lib/data";
import { useSession } from "../../lib/session";
import { useSources } from "../../lib/sources";
import { useTheme } from "../../lib/theme";

const GOALS: MatchEvent["type"][] = ["gol", "penalti", "contra"];
const PERIOD_TXT: Partial<Record<MatchEvent["type"], string>> = {
  inicio: "Começou o jogo", intervalo: "Fim do 1º tempo", segundo_tempo: "Começou o 2º tempo",
  fim_tempo: "Fim do tempo normal", prorrogacao: "Começou a prorrogação", penaltis: "Disputa de pênaltis", fim_jogo: "Fim de jogo",
};
/** Lances: nome do lance e ícone (sem vermelho). */
const PLAY_TXT: Partial<Record<MatchEvent["type"], [string, string]>> = {
  chute_gol: ["Chute no gol", "🧤"], chute_fora: ["Chute para fora", "↗"], chute_bloqueado: ["Chute bloqueado", "🛡"],
  trave: ["Bola na trave!", "🥅"], cruzamento: ["Cruzamento perigoso", "↪"], escanteio: ["Escanteio", "⚑"],
  impedimento: ["Impedimento", "⊘"], parada: ["Jogo parado", "✚"],
  chute: ["Finalização", "◎"], lateral: ["Lateral", "⇥"], falta: ["Falta", "✋"], perigo: ["Jogada perigosa", "⚡"],
  var: ["VAR", "▣"], lance: ["Lance", "•"],
};
// cores pedidas pelo torcedor só para estes símbolos: cartões e setas de substituição
const YELLOW = "#facc15", RED = "#dc2626", GREEN = "#16a34a";
const LIVE_EVERY = 10_000;

export default function Jogo() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { prefs } = useSession();
  const { byId } = useSources();
  const channels = prefs?.channels ?? [];
  // jogo ao vivo: a cada 10 s; perto do início: a cada 30 s; nos outros casos: a cada 5 min
  const [every, setEvery] = useState(5 * 60_000);
  const [playing, setPlaying] = useState<string | null>(null);
  const livesRef = useRef<{ at: number; list: Item[] }>({ at: 0, list: [] });
  const { data, loading, error, reload } = useLoad<{ m: Match | null; lives: Item[] }>(async () => {
    // as narrações (lives dos canais) mudam devagar: busca de novo a cada 30 s, não a cada 10 s
    const fresh = Date.now() - livesRef.current.at > 25_000;
    const [m, lives] = await Promise.all([getMatch(Number(id)), fresh ? getLives(channels).catch(() => [] as Item[]) : Promise.resolve(null)]);
    // só lives no ar que estão narrando este jogo do Grêmio
    if (lives) livesRef.current = { at: Date.now(), list: m ? lives.filter((l) => narratesMatch(l, m)) : [] };
    if (m) m.live = m.details?.live ?? null;
    setEvery(m && isLiveMatch(m) ? LIVE_EVERY : nearKickoff(m) ? 30_000 : 5 * 60_000);
    return { m, lives: livesRef.current.list };
  }, [id, channels.join()], { m: null, lives: [] }, every);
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
  const notes = m.notes ?? [];
  const row = (x: TimelineItem, i: number) => x.note ? <NoteRow key={"n" + x.note.key} n={x.note} /> : <EventRow key={i} e={x.e!} team={team(x.e!.side)} />;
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

        {narration}

        {live || done ? <StatsCard m={m} /> : null}

        {live ? <>
          <Section title="Lance a lance" note="atualiza sozinho a cada 10 s" />
          {card(ev.length || notes.length ? withNotes(ev, notes).reverse().map(row) : <Text style={{ color: t.muted }}>Os lances aparecem aqui assim que acontecem.</Text>)}
        </> : null}

        {!live ? card(<>
          <Text style={[s.h3, { color: t.fg, marginBottom: 4 }]}>Ficha do jogo</Text>
          {info("Estádio", m.venue)}{info("Cidade", cityPt(m.city))}{info("Árbitro", m.referee ?? "Não informado")}
          {info("Público", d?.attendance ? d.attendance.toLocaleString("pt-BR") + " pessoas" : null)}
        </>) : null}

        {!live && !done ? <>
          {!hasLineups ? <Empty>As escalações aparecem aqui cerca de 1 hora antes do jogo.</Empty> : null}
        </> : null}

        {done ? (!d ? <Empty>O resumo deste jogo ainda está sendo preparado. Volte em alguns minutos.</Empty> : <>
          <Section title="Gols" />
          {card(goals.length || notes.length ? withNotes(goals, notes).map(row) : <Text style={{ color: t.muted }}>Sem gols.</Text>)}

          {cards.length ? <><Section title="Cartões" />{card(cards.map((c, i) => <EventRow key={i} e={c} team={team(c.side)} />))}</> : null}

          {subs.length ? <><Section title="Substituições" />{card(subs.map((c, i) => <EventRow key={i} e={c} team={team(c.side)} />))}</> : null}
        </>) : null}

        {hasLineups ? <>
          <Section title="Escalações" />
          <LineupCard l={d!.lineups.home} name={m.home_team} />
          <LineupCard l={d!.lineups.away} name={m.away_team} />
        </> : null}
        <Text style={{ color: t.muted, fontSize: 11, marginTop: 8 }}>Dados: ESPN, ge (lance a lance) e football-data.org.</Text>
      </ScrollView>
    </View>
  );
}

/** Comentário automático: como fica o Grêmio na tabela (aparece logo depois do gol). */
function NoteRow({ n }: { n: MatchNote }) {
  const t = useTheme();
  return (
    <View style={[s.row, { gap: 10, paddingVertical: 7, alignItems: "flex-start" }]}>
      <Text style={{ width: 52, color: t.muted, fontWeight: "800", fontVariant: ["tabular-nums"] }}>{n.min && !/^fim|encerrado/i.test(n.min) ? n.min : ""}</Text>
      <View style={{ width: 22, alignItems: "center" }}><Text style={{ fontSize: 16, color: t.blue, fontWeight: "800" }}>⇅</Text></View>
      <View style={{ flex: 1, backgroundColor: t.chip, borderLeftWidth: 3, borderLeftColor: t.blue, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 10 }}>
        <Text style={{ color: t.blue, fontSize: 11, fontWeight: "800", letterSpacing: 0.5, textTransform: "uppercase" }}>Tabela do Brasileirão</Text>
        <Text style={{ color: t.fg, fontWeight: "600", fontSize: 14 }}>{n.text}</Text>
      </View>
    </View>);
}

/** Cartãozinho amarelo ou vermelho. */
function CardIcon({ red }: { red?: boolean }) {
  return <View accessibilityLabel={red ? "Cartão vermelho" : "Cartão amarelo"}
    style={{ width: 11, height: 15, borderRadius: 2, backgroundColor: red ? RED : YELLOW, borderWidth: 1, borderColor: "rgba(0,0,0,0.15)", transform: [{ rotate: "8deg" }] }} />;
}

function EventRow({ e, team }: { e: MatchEvent; team: string }) {
  const t = useTheme();
  // Grêmio em azul; adversário em preto (ou branco no tema escuro)
  const teamColor = /gr[eê]mio/i.test(team) ? t.blue : t.fg;
  const period = PERIOD_TXT[e.type];
  const time = (color: string) => <Text style={{ width: 52, color, fontWeight: "800", fontVariant: ["tabular-nums"] }}>{e.min}</Text>;
  const slot = (child: React.ReactNode) => <View style={{ width: 22, alignItems: "center" }}>{child}</View>;
  if (period) return (
    <View style={[s.row, { gap: 10, paddingVertical: 7 }]}>
      {time(t.muted)}
      {slot(<Text style={{ color: t.fg }}>⏱</Text>)}
      <Text style={{ flex: 1, color: t.fg, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5, fontSize: 13 }}>{period}</Text>
    </View>);
  const play = PLAY_TXT[e.type];
  if (play) return (
    <View style={[s.row, { gap: 10, paddingVertical: 6, alignItems: "flex-start" }]}>
      {time(t.muted)}
      {slot(<Text style={{ color: e.type === "escanteio" || e.type === "perigo" ? t.blue : t.fg, fontSize: 15 }}>{play[1]}</Text>)}
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.fg, fontWeight: e.type === "lance" ? "500" : "600", fontSize: 14 }}>{e.label ?? play[0]}{team ? <Text style={{ color: teamColor, fontWeight: "800" }}>{" · " + team}</Text> : null}</Text>
        {e.player || e.other ? <Text style={{ color: t.muted, fontSize: 12 }}>{[e.type === "cruzamento" ? "" : e.player, e.other].filter(Boolean).join(" · ")}</Text> : null}
      </View>
    </View>);
  if (e.type === "sub") return (
    <View style={[s.row, { gap: 10, paddingVertical: 7, alignItems: "flex-start" }]}>
      {time(t.blue)}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={[s.row, { gap: 10 }]}>{slot(<Text style={{ color: GREEN, fontSize: 13 }}>▲</Text>)}<Text style={{ flex: 1, color: t.fg, fontWeight: "600" }}>Entrou {e.player}</Text></View>
        <View style={[s.row, { gap: 10 }]}>{slot(<Text style={{ color: RED, fontSize: 13 }}>▼</Text>)}<Text style={{ flex: 1, color: t.fg }}>Saiu {e.other ?? "?"}</Text></View>
        <Text style={{ color: t.muted, fontSize: 12, marginLeft: 32 }}>{team}</Text>
      </View>
    </View>);
  const icon = ({ gol: "⚽", penalti: "⚽", contra: "⚽", penalti_perdido: "✕" } as Record<string, string>)[e.type] ?? "";
  const extra = e.type === "gol" && e.other ? `assistência: ${e.other}` : e.type === "penalti" ? "de pênalti" : e.type === "contra" ? "gol contra"
    : e.type === "amarelo" ? "cartão amarelo" : e.type === "vermelho" ? "cartão vermelho" : e.type === "penalti_perdido" ? "pênalti perdido" : null;
  const goal = GOALS.includes(e.type);
  return (
    <View style={[s.row, { gap: 10, paddingVertical: 7 }]}>
      {time(t.blue)}
      {slot(e.type === "amarelo" ? <CardIcon /> : e.type === "vermelho" ? <CardIcon red /> : <Text style={{ color: t.fg }}>{icon}</Text>)}
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.fg, fontWeight: goal ? "800" : "600" }}>{goal ? `GOL! ${e.player}` : e.player}</Text>
        <Text style={{ color: t.muted, fontSize: 12 }}>{team}{extra ? ` · ${extra}` : ""}</Text>
      </View>
    </View>
  );
}

/** Card de estatísticas: posse de bola, finalizações, escanteios, passes certos e cartões de cada time. */
function StatsCard({ m }: { m: Match }) {
  const t = useTheme();
  const h = m.details?.stats?.home ?? null, a = m.details?.stats?.away ?? null;
  const gremioAway = /gr[eê]mio/i.test(m.away_team) && !/gr[eê]mio/i.test(m.home_team);
  // Grêmio sempre em azul; o adversário em preto (ou branco no tema escuro)
  const cH = gremioAway ? t.fg : t.blue, cA = gremioAway ? t.blue : t.fg;
  const box = (children: React.ReactNode) => <View style={[s.card, { backgroundColor: t.surface, borderColor: t.line, padding: 12 }]}>{children}</View>;
  if (!h && !a) return FINISHED.includes(m.status) ? null : box(<>
    <Text style={[s.h3, { color: t.fg }]}>Estatísticas</Text>
    <Text style={{ color: t.muted, marginTop: 4 }}>As estatísticas aparecem aqui assim que o jogo começar.</Text>
  </>);
  const n = (x: TeamStats | null, k: keyof TeamStats) => x?.[k] ?? null;
  const pass = (x: TeamStats | null) => (x?.totalPasses ? Math.round((100 * (x.accuratePasses ?? 0)) / x.totalPasses) : null);
  const row = (label: string, hv: number | null, av: number | null, pct = false, extra?: [React.ReactNode, React.ReactNode]) => {
    if (hv == null && av == null) return null;
    const hh = hv ?? 0, aa = av ?? 0, sum = hh + aa;
    const share = sum ? hh / sum : 0.5;
    const txt = (v: number | null) => (v == null ? "–" : pct ? `${Math.round(v)}%` : String(v));
    return (
      <View key={label} style={{ paddingVertical: 7, borderTopWidth: 1, borderTopColor: t.line }}>
        <View style={[s.row, { justifyContent: "space-between" }]}>
          <View style={[s.row, { gap: 6, minWidth: 56 }]}><Text style={{ color: cH, fontWeight: "800", fontSize: 15, fontVariant: ["tabular-nums"] }}>{txt(hv)}</Text>{extra?.[0]}</View>
          <Text style={{ color: t.muted, fontSize: 13, fontWeight: "600" }}>{label}</Text>
          <View style={[s.row, { gap: 6, minWidth: 56, justifyContent: "flex-end" }]}>{extra?.[1]}<Text style={{ color: cA, fontWeight: "800", fontSize: 15, fontVariant: ["tabular-nums"] }}>{txt(av)}</Text></View>
        </View>
        {sum > 0 ? <View style={{ flexDirection: "row", height: 5, borderRadius: 3, overflow: "hidden", marginTop: 5, backgroundColor: t.chip, gap: 2 }}>
          <View style={{ flex: share, backgroundColor: cH, borderRadius: 3 }} />
          <View style={{ flex: 1 - share, backgroundColor: cA, borderRadius: 3 }} />
        </View> : null}
      </View>
    );
  };
  const yH = n(h, "yellowCards"), yA = n(a, "yellowCards"), rH = n(h, "redCards"), rA = n(a, "redCards");
  return box(<>
    <View style={[s.row, { justifyContent: "space-between", marginBottom: 6 }]}>
      <Text style={{ color: cH, fontWeight: "800", flex: 1 }} numberOfLines={1}>{m.home_team}</Text>
      <Text style={[s.h3, { color: t.fg }]}>Estatísticas</Text>
      <Text style={{ color: cA, fontWeight: "800", flex: 1, textAlign: "right" }} numberOfLines={1}>{m.away_team}</Text>
    </View>
    {row("Posse de bola", n(h, "possessionPct"), n(a, "possessionPct"), true)}
    {row("Finalizações", n(h, "totalShots"), n(a, "totalShots"))}
    {row("Finalizações no gol", n(h, "shotsOnTarget"), n(a, "shotsOnTarget"))}
    {row("Escanteios", n(h, "wonCorners"), n(a, "wonCorners"))}
    {row("Passes certos", pass(h), pass(a), true)}
    {row("Cartões amarelos", yH, yA, false, [<CardIcon key="h" />, <CardIcon key="a" />])}
    {row("Cartões vermelhos", rH, rA, false, [<CardIcon key="h" red />, <CardIcon key="a" red />])}
  </>);
}

function PlayerRow({ p }: { p: Player }) {
  const t = useTheme();
  return (
    <View style={[s.row, { gap: 8, paddingVertical: 5 }]}>
      <Text style={{ width: 24, textAlign: "right", color: t.muted, fontVariant: ["tabular-nums"] }}>{p.n ?? ""}</Text>
      <Text style={{ width: 32, color: t.muted, fontSize: 11, fontWeight: "700" }}>{p.pos === "SUB" ? "" : p.pos}</Text>
      <Text style={{ flex: 1, color: t.fg }} numberOfLines={1}>{p.name}</Text>
      {p.goals ? <Text style={{ color: t.fg }}>{"⚽".repeat(p.goals)}</Text> : null}
      {p.card === "amarelo" ? <CardIcon /> : p.card === "vermelho" ? <CardIcon red /> : null}
      {p.out ? <Text style={{ color: t.muted, fontSize: 12 }}><Text style={{ color: RED }}>▼</Text> {p.out}</Text> : null}
      {p.in ? <Text style={{ color: t.blue, fontSize: 12, fontWeight: "700" }}><Text style={{ color: GREEN }}>▲</Text> {p.in}</Text> : null}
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
