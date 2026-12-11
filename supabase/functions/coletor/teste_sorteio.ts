// Testes das tabelas do ano novo e do sorteio dos grupos da Libertadores.
// Os textos imitam a Wikipédia em inglês (formato real da Libertadores 2026).
// Rodar: node --experimental-strip-types teste_sorteio.ts
import assert from "node:assert/strict";
import { crestKey, standingsSig, drawStep, newTableAlerts, parseDrawWhen, parseWikiDraw, parseWikiGroups, parseWikiPots, seasonOf, seasonsToFetch, staleMatchIds, standingsSeason, wikiTeams,
  type Draw } from "./index.ts";

// ---------- 1) temporadas ----------
assert.deepEqual(seasonsToFetch(new Date("2026-12-11T12:00:00Z")), [2026, 2027], "em dezembro procura também 2027");
assert.deepEqual(seasonsToFetch(new Date("2027-03-01T12:00:00Z")), [2027]);
assert.equal(seasonOf("2027-01-01T01:00:00Z"), 2026, "22h de 31/12 em Brasília ainda é 2026");
assert.equal(standingsSeason({ children: [{ name: "2027 Campeonato Gaucho, Group A" }] }, 2026), 2027);
assert.equal(standingsSeason({ children: [{ name: "Group A" }] }, 2026), 2026);

const now = new Date("2026-12-11T12:00:00Z");
const before = [
  { id: 1, competition: "Brasileirão", kickoff_at: "2026-12-03T00:30:00Z" },
  { id: 2, competition: "Gauchão", kickoff_at: "2027-01-09T20:00:00Z" },
  { id: 3, competition: "Gauchão", kickoff_at: "2027-01-13T22:00:00Z" },
];
// jogo já jogado que a fonte parou de mandar (virada do ano) NÃO sai; jogo futuro que sumiu sai
assert.deepEqual(staleMatchIds(before, [{ id: 2 }], now), [3]);

const m = (id: number, competition: string, kickoff_at: string, home = "Grêmio", away = "Ypiranga") => ({ id, competition, kickoff_at, home_team: home, away_team: away });
// tabela do Brasileirão 2027 sai: 1 aviso; 1 jogo novo do Gauchão (rodada marcada): sem aviso
const al = newTableAlerts(before, [
  m(1, "Brasileirão", "2026-12-03T00:30:00Z"), m(2, "Gauchão", "2027-01-09T20:00:00Z"), m(3, "Gauchão", "2027-01-13T22:00:00Z"),
  m(4, "Gauchão", "2027-01-16T20:00:00Z", "São Luiz-RS", "Grêmio"),
  m(10, "Brasileirão", "2027-02-03T22:00:00Z", "Grêmio", "Bahia"), m(11, "Brasileirão", "2027-01-28T23:30:00Z", "Santos", "Grêmio"),
], now);
assert.equal(al.length, 1, JSON.stringify(al));
assert.equal(al[0].title, "Saiu a tabela do Brasileirão 2027");
assert.match(al[0].body!, /2 jogos do Grêmio marcados\. Estreia: Santos x Grêmio, qui 28\/01 às 20:30/);
assert.match(al[0].url!, /jogos\?comp=Brasileir%C3%A3o&temporada=2027/);
assert.equal(newTableAlerts([], [m(10, "Brasileirão", "2027-02-03T22:00:00Z")], now).length, 0, "banco vazio não avisa");
// fase de grupos da Libertadores: 6 jogos novos de uma vez numa competição que já tinha jogos → "Novos jogos"
const lib = [m(20, "Libertadores", "2027-02-01T22:00:00Z")];
const al2 = newTableAlerts([...before, ...lib], [...lib, ...[0, 1, 2, 3, 4, 5].map((i) => m(30 + i, "Libertadores", `2027-04-${String(7 + i * 7).padStart(2, "0")}T23:30:00Z`))], now);
assert.equal(al2[0]?.title, "Novos jogos do Grêmio no Libertadores 2027");

// ---------- 2) Wikipédia: potes, grupos, horário ----------
const POTS = `==Draw==
The draw for the group stage will be held on 17 March 2027, 20:00 [[Time in Paraguay|PYT]] ([[UTC−03:00|UTC−3]]), at the CONMEBOL Convention Centre in [[Luque]], Paraguay.
{| class="wikitable"
!Pot 1
!Pot 2
|-
|valign=top|{{unbulleted list
|{{fbaicon|URU}} [[Club Nacional de Football|Nacional]]
|{{fbaicon|PER}} [[FBC Melgar|Melgar]]
}}
|valign=top|{{unbulleted list
|{{fbaicon|VEN}} [[Deportivo La Guaira F.C.|Deportivo La Guaira]]
}}
|}
{| class="wikitable"
|+Group stage draw
|-
!Pot 1
!Pot 2
!Pot 3
!Pot 4
|-
|valign=top|{{unbulleted list
|{{fbaicon|BRA}} [[SE Palmeiras|Palmeiras]] (1){{Cref2|group=Group stage draw|TH}}
|{{fbaicon|BRA}} [[CR Flamengo|Flamengo]] (2)
|{{fbaicon|ARG}} [[Boca Juniors]] (4)
|{{fbaicon|URU}} [[Peñarol]] (5)
|{{fbaicon|BRA}} [[Fluminense FC|Fluminense]] (11)
|{{fbaicon|ECU}} [[Independiente del Valle]] (16)
|{{fbaicon|PAR}} [[Club Olimpia|Olimpia]] (12)
|{{fbaicon|BRA}} [[Grêmio FBPA|Grêmio]] (15)
}}
|valign=top|{{unbulleted list
|{{fbaicon|BOL}} [[Club Bolívar|Bolívar]] (23)
|{{fbaicon|BRA}} [[Cruzeiro EC|Cruzeiro]] (29)
|{{fbaicon|CHI}} [[Colo-Colo]] (19)
|{{fbaicon|PER}} [[Club Universitario de Deportes|Universitario]] (32)
|{{fbaicon|COL}} [[Atlético Junior|Junior]] (34)
|{{fbaicon|ARG}} [[Rosario Central]] (48)
|{{fbaicon|CHI}} [[Universidad de Chile]] (40)
|{{fbaicon|PER}} [[Club Alianza Lima|Alianza Lima]] (30)
}}
|valign=top|{{unbulleted list
|{{fbaicon|ARG}} [[Argentinos Juniors]] (50)
|{{fbaicon|BOL}} [[Club Always Ready|Always Ready]] (64)
|{{fbaicon|ARG}} [[Club Atlético Platense|Platense]] (223)
|{{fbaicon|BRA}} [[EC Bahia|Bahia]] (60)
|{{fbaicon|URU}} [[Liverpool F.C. (Montevideo)|Liverpool]] (70)
|{{fbaicon|VEN}} [[Carabobo F.C.|Carabobo]] (90)
|{{fbaicon|COL}} [[Independiente Santa Fe|Santa Fe]] (53)
|{{fbaicon|ARG}} [[Independiente Rivadavia]] (No rank)
}}
|valign=top|{{unbulleted list
|{{fbaicon|PAR}} [[Club Nacional (Paraguay)|Nacional]] (100)
|{{fbaicon|ECU}} [[C.S.D. Macará|Macará]] (No rank)
|{{fbaicon|VEN}} [[Metropolitanos F.C.|Metropolitanos]] (No rank)
|{{fbaicon|ARG}} [[Club Atlético Belgrano|Belgrano]] (No rank)
|{{fbaicon|BRA}} [[Club Athletico Paranaense|Athletico Paranaense]] (25){{Cref2|group=Group stage draw|Q3}}
|{{fbaicon|BRA}} [[Santos FC|Santos]] (26){{Cref2|group=Group stage draw|Q3}}
|{{fbaicon|COL}} [[Atlético Nacional]] (14){{Cref2|group=Group stage draw|Q3}}
|{{fbaicon|ECU}} [[LDU Quito]] (10){{Cref2|group=Group stage draw|Q3}}
}}
|}`;
const pots = parseWikiPots(POTS)!;
assert.ok(pots, "acha a tabela de 4 potes (pula a da fase prévia, de 2 potes)");
assert.deepEqual(pots.map((p) => p.teams.length), [8, 8, 8, 8]);
assert.deepEqual(pots[0].teams[7], { name: "Grêmio", country: "BRA", pot: 1 });
assert.equal(pots[3].teams[0].name, "Nacional");
assert.deepEqual(parseDrawWhen(POTS), { at: "2027-03-17T23:00:00.000Z", confirmed: true });
assert.deepEqual(parseDrawWhen("The draw for the group stage will be held on 17 March 2027."), { at: "2027-03-17T23:00:00.000Z", confirmed: false });
assert.deepEqual(wikiTeams("|team1 = [[CR Flamengo|Flamengo]] {{fbaicon|BRA}}"), [{ name: "Flamengo", country: "BRA" }]);

// modelo das tabelas dos grupos durante o sorteio (Grupos A e B começando a encher)
const tpl = (a: string[], b: string[]) => `{{<includeonly>safesubst:</includeonly>#switch: {{{1}}}
|Group A={{#invoke:Sports table|main|style=WDL
${a.join("\n")}
|update=future
|match_PAL_EST=[[2027 Copa Libertadores group stage#A1 v A2|]]
}}
|Group B={{#invoke:Sports table|main|style=WDL
${b.join("\n")}
}}
}}`;
const PAL = "|name_PAL={{fbaicon|BRA}} [[SE Palmeiras|Palmeiras]]", GRE = "|name_GRE={{fbaicon|BRA}} [[Grêmio FBPA|Grêmio]]";
const BOL = "|name_BOL={{fbaicon|BOL}} [[Club Bolívar|Bolívar]]", ALI = "|name_ALI={{fbaicon|PER}} [[Club Alianza Lima|Alianza Lima]]";
const BAH = "|name_BAH={{fbaicon|BRA}} [[EC Bahia|Bahia]]", LIV = "|name_LIV={{fbaicon|URU}} [[Liverpool F.C. (Montevideo)|Liverpool]]";
const MAC = "|name_MAC={{fbaicon|ECU}} [[C.S.D. Macará|Macará]]", CAR = "|name_CAR={{fbaicon|VEN}} [[Carabobo F.C.|Carabobo]]";
assert.deepEqual(parseWikiGroups(tpl([PAL], [GRE])), { A: [{ name: "Palmeiras", country: "BRA" }], B: [{ name: "Grêmio", country: "BRA" }] });
assert.deepEqual(parseWikiGroups("===Group C===\n{{fbaicon|ARG}} [[Boca Juniors]]\n{{Football box\n|team1=[[CR Flamengo|Flamengo]] {{fbaicon|BRA}}\n}}"), { C: [{ name: "Boca Juniors", country: "ARG" }] });

// ---------- 3) passo a passo do sorteio ----------
const base: Draw = {
  id: "libertadores-2027-grupos", competition: "Libertadores", season: 2027, stage: "grupos", title: "Sorteio dos grupos", draw_at: "2027-03-17T23:00:00.000Z",
  draw_at_confirmed: false, place: null, status: "previsto", pots_status: "projecao", pots: [], groups: {}, events: [], lives: [], lives_at: null, source: null, source_url: null, auto: true,
};
// a) dezembro: a Wikipédia publica os potes e o horário
let d = { ...base };
let st = drawStep(d, parseWikiDraw(["", "", POTS]), new Date("2026-12-16T12:00:00Z"));
assert.equal(st.patch.pots_status, "oficial");
assert.equal(st.patch.draw_at_confirmed, true);
assert.deepEqual(st.alerts.map((a) => a.key), ["sorteio:libertadores-2027-grupos:potes"]);
assert.match(st.alerts[0].body!, /Grêmio está no Pote 1/);
d = { ...d, ...st.patch } as Draw;
// palpite de grupos semanas antes NÃO conta como sorteio
st = drawStep(d, parseWikiDraw([tpl([PAL], [GRE]), "", POTS]), new Date("2027-03-01T12:00:00Z"));
assert.equal(st.patch.groups, undefined);
// b) dia do sorteio, 10h: aviso "hoje"
st = drawStep(d, parseWikiDraw(["", "", POTS]), new Date("2027-03-17T13:00:00Z"));
assert.deepEqual(st.alerts.map((a) => a.key.split(":")[2]), ["hoje"]);
assert.match(st.alerts[0].body!, /Às 20:00/);
// c) 19h55: aviso "vai começar"
st = drawStep(d, parseWikiDraw(["", "", POTS]), new Date("2027-03-17T22:55:00Z"));
assert.deepEqual(st.alerts.map((a) => a.key.split(":")[2]), ["inicio"]);
// d) 20h05: começou; Palmeiras (campeão) no A e Grêmio no B
st = drawStep(d, parseWikiDraw([tpl([PAL], [GRE]), "", POTS]), new Date("2027-03-17T23:05:00Z"));
assert.equal(st.patch.status, "ao_vivo");
assert.deepEqual(st.patch.events!.map((e) => e.kind), ["horario", "potes", "inicio", "time", "time"]);
assert.equal(st.patch.events!.at(-1)!.text, "GRÊMIO NO GRUPO B!");
assert.deepEqual(st.alerts.map((a) => a.key.split(":")[2]), ["gremio", "inicio"]);
d = { ...d, ...st.patch } as Draw;
// e) mesmo texto de novo: nada muda
st = drawStep(d, parseWikiDraw([tpl([PAL], [GRE]), "", POTS]), new Date("2027-03-17T23:06:00Z"));
assert.deepEqual(st.patch, {});
// f) grupo do Grêmio completo (pote 2, 3 e 4) → aviso com os rivais, times em ordem de pote
st = drawStep(d, parseWikiDraw([tpl([PAL, ALI], [LIV, GRE, BOL, MAC]), "", POTS]), new Date("2027-03-17T23:20:00Z"));
assert.deepEqual(st.patch.groups!.B.map((t) => [t.name, t.pot]), [["Grêmio", 1], ["Bolívar", 2], ["Liverpool", 3], ["Macará", 4]]);
assert.deepEqual(st.patch.events!.slice(-5).map((e) => e.kind), ["time", "time", "time", "time", "grupo_gremio"]);
assert.equal(st.patch.events!.at(-1)!.text, "Grupo B completo: Grêmio, Bolívar, Liverpool, Macará.");
assert.deepEqual(st.alerts.map((a) => a.key.split(":")[2]), ["grupo-gremio", "inicio"]);
d = { ...d, ...st.patch } as Draw;
// g) correção com menos times (edição quebrada) não apaga o que já saiu
st = drawStep(d, parseWikiDraw([tpl([PAL], [GRE]), "", POTS]), new Date("2027-03-17T23:21:00Z"));
assert.equal(st.patch.groups, undefined);
// h) 5 h depois sem todos os grupos: encerra
st = drawStep(d, parseWikiDraw([tpl([PAL, ALI, BAH, CAR], [LIV, GRE, BOL, MAC]), "", POTS]), new Date("2027-03-18T04:30:00Z"));
assert.equal(st.patch.status, "encerrado");
console.log("  linha do tempo:", [...(st.patch.events ?? [])].map((e) => e.text).join(" | "));
// logo da Libertadores copiada para o Storage; classificação repetida pela ESPN em dois anos é guardada uma vez só
assert.equal(crestKey("https://a.espncdn.com/i/leaguelogos/soccer/500/58.png"), "espn-liga-58.png");
assert.equal(standingsSig([{ grp: "Grupo A", team: "Grêmio" }, { grp: "Grupo B", team: "Internacional" }]), standingsSig([{ grp: "Grupo B", team: "Internacional" }, { grp: "Grupo A", team: "Grêmio" }]));
console.log("OK: temporadas novas e sorteio");
