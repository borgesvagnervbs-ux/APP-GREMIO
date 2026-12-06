// Teste do lance a lance do ge (sem internet). Rodar: node --experimental-strip-types teste_ge.ts
import assert from "node:assert/strict";
import { parseGe, geClock, geUrlFromTeamPage, summaryToDetails, liveFromSummary } from "./index.ts";

const ath = (popularName: string, initials: string) => ({ name: popularName, popularName, position: { initials }, shirtNumber: "1" });
const squads = {
  awayTeam: { formation: "3-4-3", bench: [ath("Marcos Rocha", "LAD")], lineUp: [ath("Carlos Miguel", "GOL"), ath("Murilo", "ZAD"), ath("Alexander Barboza", "ZAE"), ath("Agustín Giay", "LAD"),
    ath("Marlon Freitas", "VOL"), ath("Lucas Evangelista", "VOL"), ath("Arthur", "LAE"), ath("Ramón Sosa", "ATA"), ath("Flaco López", "ATA"), ath("Arias", "ATA")] },
  homeTeam: { formation: "4-4-2", bench: [], lineUp: [ath("Weverton", "GOL"), ath("Balbuena", "ZAD"), ath("Wallace", "ZAG"), ath("Kannemann", "ZAE"), ath("Noriega", "VOL"),
    ath("Dodi", "VOL"), ath("Marlon", "LAE"), ath("Amuzu", "ATA"), ath("Carlos Vinícius", "ATA")] },
};
const P = (moment: string, text: string, extra: Record<string, unknown> = {}) => ({ body: { blocks: [{ text }] }, moment, period: { id: "PRIMEIRO_TEMPO", abbreviation: "1T" },
  playType: { id: "NORMAL", label: "Lance" }, title: "", details: { athlete: null, team: null }, ...extra });
const plays = [
  P("21:08", "O árbitro vai ao monitor do VAR para revisar um possível toque de mão de Wallace durante escanteio a favor do Palmeiras.", { playType: { id: "VAR", label: "VAR" } }),
  P("19:47", "Marlon Freitas lança para Sosa, que recebe livre dentro da grande área e finaliza na saída de Weverton. O goleiro do Grêmio estica o braço e faz a defesa.",
    { title: "QUE DEFESAAAAA", details: { athlete: { name: "Weverton Pereira da Silva" }, team: { slug: "gremio" } } }),
  P("19:30", "Arias cobra escanteio e o Grêmio fica com a bola."),
  P("19:11", "Resumo", { playType: { id: "SUMMARY_AUTOMATIC", label: "Resumo automático" } }),
  P("18:01", "Todos os jogadores de linha do Palmeiras estão no campo de ataque.", { title: "Pressão", details: { team: { slug: "palmeiras" } } }),
  P("16:17", "Marlon cobra a falta na área, e Noriega quase desvia a bola na direção do gol de Carlos Miguel."),
  P("14:55", "Giay comete nova falta em Amuzu para interromper a jogada de ataque do Grêmio."),
  P("13:08", "Flaco López tenta a jogada individual e avança até a linha de fundo pelo lado direito do ataque. Marlon acompanha e consegue mandar para escanteio."),
  P("11:05", "Cartão amarelo para Carlos Vinícius", { playType: { id: "CARD", label: "Cartão amarelo" } }),
  P("06:59", "Flaco López toca para Sosa no lado direito do ataque. O atacante do Palmeiras avança, finaliza de dentro da área e o Balbuena desvia para escanteio.", { title: "BOA CHANCE" }),
  P("06:23", "Arias cobra lateral com velocidade e Evangelista desvia de cabeça dentro da área. O goleiro Weverton fica com a bola."),
  P("02:45", "Barboza aciona Arthur no campo de ataque, mas exagera na força e a bola sai pela lateral."),
  P("01:31", "Palmeiras troca passes no campo de defesa."),
  P("02:20", "Marlon toca para Carlos Vinícius no meio do campo, mas o atacante do Grêmio não consegue controlar a bola. Na sequência, o árbitro marca lateral para o Palmeiras."),
  P("22:51", "Árbitro assinala pênalti para o Palmeiras após toque de mão de Wallace dentro da área.", { title: "É PÊNALTI" }),
  P("28:50", "Flaco López apresenta um sangramento na cabeça depois de uma dividida com Kannemann e recebe atendimento médico no gramado.", { playType: { id: "IMPORTANT", label: "Lance importante" } }),
  P("23:00", "", { title: "Aos 23 min do 1º tempo - revisão do VAR", playType: { id: "IMPORTANT", label: "Lance importante" } }),
  P("00:11", "Começa o jogo em Brasília.", { title: "Apita o árbitro" }),
  P("", "Tudo pronto!", { period: { id: "PRE_JOGO", abbreviation: "Pré-jogo" } }),
  P("47:10", "Dodi cruza da direita e Carlos Vinícius cabeceia por cima do gol.", { period: { id: "SEGUNDO_TEMPO" } }),
];
const html = `<script type="application/ld+json">{"homeTeam": {"@type": "SportsTeam", "name": "Grêmio"}}</script>
<script> x = {"scoreboard":{},"squads":${JSON.stringify(squads)},"y":1};
  window.x = { plays: Array.from(${JSON.stringify(plays)}),
      playsVideos: Array.from([]) }</script>`;

const g = parseGe(html, "Grêmio", "Palmeiras");
const show = g.plays.map((p) => `${p.min} ${p.label} ${p.side ?? "-"}`);
console.log(show.join("\n"));
const by = (min: string) => g.plays.find((p) => p.min === min)!;
assert.equal(g.plays.length, 15, "sem resumo, cartão, início, vídeo sem texto e pré-jogo");
const lat = g.plays.filter((p) => p.min === "3'" && p.type === "lateral"); assert.deepEqual(lat.map((p) => p.side), ["away", "home"], "lateral para o Palmeiras (dito no texto)");
assert.equal(by("23'").label, "Pênalti marcado"); assert.equal(by("23'").side, "away");
assert.equal(by("29'").type, "parada"); assert.equal(by("29'").side, "away");
assert.equal(lat[1].label, "Lateral no ataque", "bola saiu pela lateral no ataque do Palmeiras: lateral do Grêmio");
assert.equal(by("2'").side, "away", "Palmeiras troca passes");
assert.equal(g.plays.find((p) => p.min === "7'" && p.type === "lateral")!.side, "away"); assert.equal(by("7'").side, "away", "Arias cobra lateral: Palmeiras");
const def = g.plays.find((p) => p.type === "chute_gol")!;
assert.equal(def.min, "20'"); assert.equal(def.side, "away", "chute de Sosa defendido por Weverton");
assert.equal(def.other!.startsWith("QUE DEFESA:"), true, def.other!);
const esc = g.plays.find((p) => p.min === "20'" && p.type === "escanteio")!; assert.equal(esc.side, "away");
assert.equal(by("19'").label, "Pressão"); assert.equal(by("19'").side, "away", "pressão do Palmeiras");
assert.equal(by("17'").type, "falta"); assert.equal(by("17'").side, "home", "Marlon (Grêmio) cobra a falta");
assert.equal(by("15'").type, "falta"); assert.equal(by("15'").side, "home", "Giay comete falta: falta para o Grêmio");
assert.equal(by("14'").type, "escanteio"); assert.equal(by("14'").side, "away", "Flaco ataca, Marlon manda para escanteio");
assert.equal(g.plays.find((p) => p.min === "7'" && p.type === "chute_bloqueado")!.side, "away");
assert.equal(by("22'").type, "var"); assert.equal(by("22'").side, "away", "escanteio a favor do Palmeiras");
assert.equal(by("48'").type, "chute_fora"); assert.equal(by("48'").side, "home");
assert.equal(geClock("46:30", "PRIMEIRO_TEMPO")!.min, "45'+2'");
assert.equal(geClock("10:00", "SEGUNDO_TEMPO")!.min, "56'");
assert.equal(geClock("", "PRE_JOGO"), null);
assert.equal(geUrlFromTeamPage('<a href="https://ge.globo.com/futebol/copa-do-brasil/jogo/06-12-2026/gremio-palmeiras.ghtml">', "2026-12-06T19:00:00Z"),
  "https://ge.globo.com/futebol/copa-do-brasil/jogo/06-12-2026/gremio-palmeiras.ghtml");
// junta com os eventos da ESPN (cartões) na ordem do tempo
const espn = { header: { competitions: [{ competitors: [{ homeAway: "home", score: "0", team: { id: "6273", displayName: "Grêmio" } }, { homeAway: "away", score: "0", team: { id: "2029", displayName: "Palmeiras" } }],
  status: { displayClock: "23'", period: 1, type: { state: "in", name: "STATUS_FIRST_HALF" } } }] },
  keyEvents: [{ type: { text: "Yellow Card", type: "yellow-card" }, clock: { value: 670, displayValue: "12'" }, period: { number: 1 }, team: { id: "6273", displayName: "Grêmio" }, participants: [{ athlete: { displayName: "Carlos Vinícius" } }] }] };
const cur = liveFromSummary(espn as never, new Date("2026-12-06T19:30:00Z"), { info: { url: "u", at: "x" }, plays: g.plays, lineups: g.lineups });
const order = cur.details.events.map((e) => e.min);
assert.deepEqual(order.slice(0, 7), ["1'", "2'", "3'", "3'", "7'", "7'", "12'"], order.join(","));
assert.equal(cur.details.events[0].type, "inicio", "começou o jogo (a ESPN não mandou o marco)");
assert.equal(cur.details.lineups.home!.starters.length, 9, "escalação do ge quando a ESPN não tem");
assert.equal(cur.details.ge!.url, "u");
assert.equal(summaryToDetails(espn as never).events.length, 1, "sem ge: só o cartão");
console.log("OK: lance a lance do ge");

// marcos do jogo quando a ESPN não manda: início, fim do 1º tempo, início do 2º e fim de jogo
{
  const { addPeriodMarks } = await import("./index.ts");
  const ev = [{ min: "4'", side: "home", type: "amarelo", player: "A" }, { min: "45'+2'", side: null, type: "lance", player: "" },
    { min: "50'", side: "away", type: "escanteio", player: "" }] as never[];
  const a = structuredClone(ev).slice(0, 2); addPeriodMarks(a, "PAUSED", 1);
  assert.deepEqual(a.map((e: { type: string }) => e.type), ["inicio", "amarelo", "lance", "intervalo"]);
  const b = structuredClone(ev); addPeriodMarks(b, "IN_PLAY", 2);
  assert.deepEqual(b.map((e: { type: string }) => e.type), ["inicio", "amarelo", "lance", "intervalo", "segundo_tempo", "escanteio"]);
  const c = structuredClone(b); addPeriodMarks(c, "FINISHED", 2);
  assert.deepEqual(c.map((e: { type: string }) => e.type), ["inicio", "amarelo", "lance", "intervalo", "segundo_tempo", "escanteio", "fim_jogo"]);
  const d = structuredClone(ev); addPeriodMarks(d, "TIMED", null); assert.equal(d.length, 3);
  console.log("OK: marcos do jogo");
}
