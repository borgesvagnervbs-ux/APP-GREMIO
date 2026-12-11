// Sorteio dos grupos (Libertadores): data, onde assistir, linha do tempo ao vivo, grupos sendo montados e potes.
// Cores: só azul, preto e branco.
import { router } from "expo-router";
import { Image } from "expo-image";
import { Pressable, Text, View } from "react-native";
import { Empty, LiveCard, s, Section, useLoad } from "./ui";
import { COUNTRY_PT, dateTime, drawIsNear, getDrawLives, isGremio, until, type Draw, type DrawLive, type DrawTeam } from "../lib/data";
import { useSources } from "../lib/sources";
import { useTheme } from "../lib/theme";

const GROUPS = "ABCDEFGH".split("");
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
/** Momentos do dia do sorteio mostram a hora; os de antes (potes, horário confirmado) mostram o dia. */
const days = (iso: string) => Math.ceil((Date.parse(iso) - Date.now()) / 86400_000);

export function DrawPanel({ d }: { d: Draw }) {
  const t = useTheme();
  const live = d.status === "ao_vivo";
  const done = d.status === "encerrado";
  const near = drawIsNear(d);
  const gg = Object.entries(d.groups ?? {}).find(([, l]) => l.some((x) => isGremio(x.name)));
  const myPot = d.pots.find((p) => p.teams.some((x) => isGremio(x.name)))?.pot;
  const placed = Object.values(d.groups ?? {}).reduce((n, l) => n + l.length, 0);

  // ---------- cabeçalho ----------
  const head = (
    <View style={[s.card, { backgroundColor: "#000", borderColor: "#000", padding: 14, gap: 6, marginTop: 6 }]}>
      <View style={[s.row, { justifyContent: "space-between", gap: 8 }]}>
        <Text style={[s.h3, { color: "#fff", flexShrink: 1 }]}>{d.title} · {d.competition} {d.season}</Text>
        <Text style={[s.tag, { backgroundColor: live ? t.blue : "#fff", color: live ? "#fff" : "#000" }]}>
          {live ? "● AO VIVO" : done ? "ENCERRADO" : d.draw_at && days(d.draw_at) <= 0 ? "HOJE" : d.draw_at ? `FALTAM ${days(d.draw_at)} DIAS` : "EM BREVE"}
        </Text>
      </View>
      {d.draw_at ? <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>
        {dateTime(d.draw_at).split(" · ")[0]} · {d.draw_at_confirmed ? `${hhmm(d.draw_at)} (Brasília)` : "horário a confirmar (deve ser à noite)"}
        {!done && !live && d.draw_at && Date.parse(d.draw_at) - Date.now() < 86400_000 ? ` · começa em ${until(d.draw_at)}` : ""}
      </Text> : null}
      {d.place ? <Text style={{ color: "#cfd8e3", fontSize: 12 }}>{d.place}</Text> : null}
      {gg ? <Text style={{ color: "#5fb0f0", fontSize: 16, fontWeight: "800", marginTop: 4 }}>Grêmio no Grupo {gg[0]}</Text>
        : myPot ? <Text style={{ color: "#5fb0f0", fontSize: 14, fontWeight: "700", marginTop: 4 }}>Grêmio no Pote {myPot}{d.pots_status === "projecao" ? " (projeção)" : ""}</Text> : null}
      {live ? <Text style={{ color: "#cfd8e3", fontSize: 12 }}>{placed} de 32 times sorteados · a tela se atualiza sozinha</Text> : null}
    </View>
  );

  // ---------- onde assistir ----------
  const watch = <>
    <Section title="Onde assistir" note={near ? "ao vivo no app" : undefined} />
    {near && !done ? <DrawLives d={d} /> : <Empty>{done ? "O sorteio já terminou. Os vídeos com a repercussão ficam na aba Vídeos."
      : "No dia do sorteio, as transmissões ao vivo no YouTube (Conmebol, canais esportivos e do Grêmio) aparecem aqui, para assistir sem sair do app. Você também recebe uma notificação quando estiver para começar."}</Empty>}
  </>;

  // ---------- linha do tempo ----------
  const drawDay = d.draw_at ? dayOf(d.draw_at) : null;
  const stamp = (iso: string) => (drawDay && dayOf(iso) !== drawDay ? dayOf(iso) : hhmm(iso));
  const evs = [...(d.events ?? [])].reverse();
  const timeline = evs.length ? <>
    <Section title="Linha do tempo" note={live ? "● ao vivo" : undefined} />
    <View style={[s.card, { backgroundColor: t.surface, borderColor: t.line, paddingVertical: 4 }]}>
      {evs.map((e, i) => {
        const strong = e.gremio || e.kind === "grupo_gremio";
        return (
          <View key={i} style={[s.row, { gap: 10, paddingHorizontal: 12, paddingVertical: 9, alignItems: "flex-start", borderTopWidth: i ? 1 : 0, borderTopColor: t.line,
            backgroundColor: strong ? t.chip : "transparent" }]}>
            <Text style={{ width: 44, color: t.muted, fontSize: 12, fontVariant: ["tabular-nums"], paddingTop: 2 }}>{stamp(e.at)}</Text>
            {e.grp ? <Text style={[s.tag, { backgroundColor: strong ? t.blue : "#000", color: "#fff", marginTop: 1 }]}>{e.grp}</Text>
              : <View style={[s.dot, { backgroundColor: t.blue, marginTop: 4 }]} />}
            <Text style={{ flex: 1, color: strong ? t.blue : t.fg, fontWeight: strong ? "800" : "500", fontSize: 14 }}>{e.text}</Text>
          </View>
        );
      })}
    </View>
  </> : null;

  // ---------- grupos ----------
  const order = [...GROUPS].sort((a, b) => Number(gg?.[0] === b) - Number(gg?.[0] === a));
  const slot = (tm: DrawTeam | undefined, pot: number) => {
    const me = tm && isGremio(tm.name);
    return (
      <View key={pot} style={[s.row, { gap: 6, paddingVertical: 5, paddingHorizontal: 8, borderTopWidth: pot > 1 ? 1 : 0, borderTopColor: t.line, backgroundColor: me ? t.blue : "transparent" }]}>
        <Text style={{ width: 14, color: me ? "#fff" : t.muted, fontSize: 11, fontWeight: "700" }}>{pot}</Text>
        <Text numberOfLines={1} style={{ flex: 1, color: me ? "#fff" : tm ? t.fg : t.muted, fontWeight: me ? "800" : tm ? "600" : "400", fontSize: 13 }}>{tm ? tm.name : "a sortear"}</Text>
        {tm?.country ? <Text style={{ color: me ? "#fff" : t.muted, fontSize: 10 }}>{tm.country}</Text> : null}
      </View>
    );
  };
  const groups = <>
    <Section title="Grupos" note={placed ? `${placed}/32 sorteados` : "montados ao vivo no dia"} />
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {order.map((g) => {
        const list = d.groups?.[g] ?? [];
        // cada time na linha do seu pote; time sem pote conhecido vai para a primeira linha livre
        const slots: (DrawTeam | undefined)[] = [undefined, undefined, undefined, undefined];
        for (const x of list) if (x.pot && x.pot <= 4 && !slots[x.pot - 1]) slots[x.pot - 1] = x;
        for (const x of list) if (!slots.includes(x)) { const i = slots.findIndex((y) => !y); if (i >= 0) slots[i] = x; }
        const byPot = (p: number) => slots[p - 1];
        const mine = gg?.[0] === g;
        return (
          <View key={g} style={[s.card, { flexBasis: "47%", flexGrow: 1, backgroundColor: t.surface, borderColor: mine ? t.blue : t.line, borderWidth: mine ? 2 : 1, overflow: "hidden" }]}>
            <Text style={[s.h3, { color: "#fff", backgroundColor: mine ? t.blue : "#000", paddingHorizontal: 8, paddingVertical: 4 }]}>Grupo {g}</Text>
            {[1, 2, 3, 4].map((p) => slot(byPot(p), p))}
          </View>
        );
      })}
    </View>
    <Text style={{ color: t.muted, fontSize: 11, marginTop: 6 }}>Cada grupo recebe 1 time de cada pote. Times do mesmo país não caem no mesmo grupo (menos os que vêm da fase prévia).</Text>
  </>;

  // ---------- potes ----------
  const pots = <>
    <Section title="Potes" note={d.pots_status === "oficial" ? "ranking da Conmebol" : "projeção"} />
    {d.pots_status !== "oficial" ? <Text style={{ color: t.muted, fontSize: 12, marginBottom: 8 }}>
      {d.source ?? "Projeção."} O app troca pelos potes oficiais assim que forem divulgados.</Text> : null}
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {d.pots.map((p) => (
        <View key={p.pot} style={[s.card, { flexBasis: "47%", flexGrow: 1, backgroundColor: t.surface, borderColor: myPot === p.pot ? t.blue : t.line, borderWidth: myPot === p.pot ? 2 : 1, overflow: "hidden" }]}>
          <Text style={[s.h3, { color: "#fff", backgroundColor: myPot === p.pot ? t.blue : "#000", paddingHorizontal: 8, paddingVertical: 4 }]}>Pote {p.pot}</Text>
          {p.teams.map((tm, i) => {
            const me = isGremio(tm.name);
            const drawn = Object.entries(d.groups ?? {}).find(([, l]) => l.some((x) => x.name === tm.name))?.[0];
            return (
              <View key={tm.name + i} style={{ paddingVertical: 5, paddingHorizontal: 8, borderTopWidth: i ? 1 : 0, borderTopColor: t.line, backgroundColor: me ? t.chip : "transparent" }}>
                <View style={[s.row, { gap: 6 }]}>
                  <Text numberOfLines={1} style={{ flex: 1, color: me ? t.blue : t.fg, fontWeight: me ? "800" : "500", fontSize: 13, textDecorationLine: drawn && !me ? "line-through" : "none" }}>{tm.name}</Text>
                  {drawn ? <Text style={[s.tag, { backgroundColor: me ? t.blue : "#000", color: "#fff" }]}>{drawn}</Text>
                    : tm.country ? <Text style={{ color: t.muted, fontSize: 10 }}>{COUNTRY_PT[tm.country] ?? tm.country}</Text> : null}
                </View>
                {tm.note ? <Text style={{ color: t.muted, fontSize: 11 }}>{tm.note}</Text> : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  </>;

  return <View style={{ gap: 2 }}>
    {head}
    {live ? <>{watch}{timeline}{groups}{pots}</> : done ? <>{groups}{timeline}{pots}</> : <>{watch}{pots}{groups}{timeline}</>}
  </View>;
}

/** Lives do dia do sorteio: as dos canais do app que falam do sorteio e as encontradas no YouTube. */
function DrawLives({ d }: { d: Draw }) {
  const t = useTheme();
  const { byId } = useSources();
  const { data } = useLoad(() => getDrawLives(d), [d.id, d.lives?.length], { items: [], found: [] }, 60_000);
  if (!data.items.length && !data.found.length) return <Empty>Procurando transmissões no YouTube... As lives aparecem aqui assim que os canais abrirem a transmissão.</Empty>;
  return <View style={{ gap: 8 }}>
    {data.items.map((l) => <LiveCard key={l.id} item={l} src={byId[l.source_id]} reminded={false} onToggle={() => {}} />)}
    {data.found.map((l) => <FoundLive key={l.id} l={l} t={t} />)}
  </View>;
}
function FoundLive({ l, t }: { l: DrawLive; t: ReturnType<typeof useTheme> }) {
  return (
    <Pressable onPress={() => router.push(`/video/${l.id}`)} accessibilityRole="button"
      style={({ pressed }) => [s.card, s.row, { gap: 10, padding: 8, backgroundColor: t.surface, borderColor: t.line, opacity: pressed ? 0.85 : 1 }]}>
      <View style={{ width: 112, aspectRatio: 16 / 9, borderRadius: 8, overflow: "hidden", backgroundColor: "#000" }}>
        {l.thumb ? <Image source={{ uri: l.thumb }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : null}
        <Text style={[s.tag, { position: "absolute", left: 4, top: 4, backgroundColor: l.status === "live" ? t.blue : "#000", color: "#fff" }]}>{l.status === "live" ? "● AO VIVO" : "EM BREVE"}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={{ color: t.fg, fontWeight: "700", fontSize: 14 }}>{l.title}</Text>
        <Text numberOfLines={1} style={{ color: t.muted, fontSize: 12 }}>{l.channel}</Text>
      </View>
    </Pressable>
  );
}

/** Aviso no Início: do dia anterior ao sorteio até 2 dias depois (ao vivo, com o grupo do Grêmio quando sair). */
export function DrawBanner({ d }: { d: Draw }) {
  const t = useTheme();
  if (!d.draw_at) return null;
  const left = Date.parse(d.draw_at) - Date.now();
  if (left > 2 * 86400_000 || left < -2 * 86400_000) return null;
  const live = d.status === "ao_vivo";
  const gg = Object.entries(d.groups ?? {}).find(([, l]) => l.some((x) => isGremio(x.name)));
  const rivals = gg?.[1].filter((x) => !isGremio(x.name)).map((x) => x.name) ?? [];
  const title = live ? `● AO VIVO · Sorteio da ${d.competition}` : d.status === "encerrado" ? `Grupos da ${d.competition} ${d.season}` : `Sorteio da ${d.competition} ${left < 86400_000 ? "hoje" : "amanhã"}`;
  const sub = gg ? `Grêmio no Grupo ${gg[0]}${rivals.length ? ` com ${rivals.join(", ")}` : ""}`
    : d.status === "previsto" ? `${d.draw_at_confirmed ? `Às ${hhmm(d.draw_at)}` : "À noite"} · veja os potes e onde assistir` : "Veja os grupos sendo montados";
  return (
    <Pressable onPress={() => router.navigate({ pathname: "/jogos", params: { comp: d.competition, temporada: String(d.season) } })} accessibilityRole="button"
      style={({ pressed }) => [s.card, { marginTop: 14, padding: 14, gap: 4, backgroundColor: live ? t.blue : "#000", borderColor: live ? t.blue : "#000", opacity: pressed ? 0.9 : 1 }]}>
      <Text style={[s.h3, { color: "#fff" }]}>{title}</Text>
      <Text style={{ color: "#fff", fontSize: 14 }}>{sub}</Text>
      <Text style={{ color: live ? "#fff" : "#5fb0f0", fontSize: 13, fontWeight: "700", marginTop: 2 }}>Acompanhar o sorteio ›</Text>
    </Pressable>
  );
}
