// Testes da tabela do Brasileirão ao vivo e dos comentários na timeline (dados reais da 38ª rodada de 2026).
// Rodar: node --experimental-strip-types teste_tabela.ts
import assert from "node:assert/strict";
import { liveTable, roundRows, tableNotes, fdIdFor, brDate, type StandRow, type RoundGame, type NoteState, type LiveMatch } from "./index.ts";

// tabela oficial DEPOIS da rodada 38 (football-data, 03/12/2026)
const FINAL: [number, string, number, number, number, number][] = [ // id, time, pontos, vitórias, saldo, gols pró
  [1783, "Flamengo", 82, 24, 43, 76], [1769, "Palmeiras", 75, 21, 35, 65], [1771, "Cruzeiro", 72, 22, 11, 63], [1765, "Fluminense", 63, 18, 13, 58],
  [1777, "Bahia", 60, 16, 6, 54], [1768, "Paranaense", 58, 16, 6, 57], [6685, "Santos", 56, 15, 5, 58], [4286, "Bragantino", 53, 15, 5, 48],
  [1780, "Vasco da Gama", 53, 15, 0, 52], [1766, "Mineiro", 52, 14, 1, 46], [1776, "São Paulo", 49, 13, 1, 44], [1779, "Corinthians", 47, 12, 3, 47],
  [4241, "Coritiba", 47, 12, -11, 44], [1782, "Vitória", 44, 12, -16, 44], [4364, "Mirassol", 44, 11, -8, 42], [1767, "Grêmio", 44, 11, -8, 42],
  [1770, "Botafogo", 43, 11, -16, 48], [6684, "Internacional", 41, 10, -8, 44], [4287, "Clube do Remo", 32, 7, -25, 42], [1772, "Chapecoense", 25, 5, -37, 37]];
// jogos da rodada 38 na ESPN (nomes da ESPN) e placar final
const R38: [number, string, string, number, number][] = [
  [401841338, "Athletico-PR", "São Paulo", 1, 1], [401841339, "Bahia", "Atlético-MG", 2, 1], [401841340, "Cruzeiro", "Internacional", 3, 2],
  [401841341, "Flamengo", "Chapecoense", 0, 0], [401841347, "Grêmio", "Mirassol", 1, 0], [401841343, "Palmeiras", "Coritiba", 1, 1],
  [401841344, "Bragantino", "Fluminense", 2, 1], [401841345, "Remo", "Corinthians", 0, 3], [401841346, "Santos", "Botafogo", 4, 0], [401841342, "Vasco", "Vitória", 3, 0]];

const finalRows: StandRow[] = FINAL.map(([id, team, points, won, gd, gf], i) => ({ position: i + 1, team_id: id, team, crest: null, played: 38, won, draw: 0, lost: 0,
  points, goals_for: gf, goals_against: gf - gd, goal_diff: gd, form: null, is_gremio: team === "Grêmio", updated_at: "" }));

// 1) liga os nomes da ESPN aos da tabela oficial
const ids = R38.map(([, h, a]) => [fdIdFor([h], finalRows), fdIdFor([a], finalRows)]);
assert.ok(ids.flat().every((x) => x != null), "todos os 20 times ligados: " + JSON.stringify(ids));
assert.equal(fdIdFor(["Atlético-MG", "Atletico Mineiro"], finalRows), 1766);
assert.equal(fdIdFor(["Athletico-PR"], finalRows), 1768);
assert.equal(fdIdFor(["Vasco"], finalRows), 1780);
assert.equal(fdIdFor(["Remo"], finalRows), 4287);
assert.equal(brDate(new Date("2026-12-03T00:30:00Z")), "20261202", "jogo das 21h30 de Brasília fica no dia 2");

// 2) tabela oficial ANTES da rodada (tira os resultados da rodada 38)
const before: StandRow[] = finalRows.map((r) => ({ ...r }));
for (const [, h, a, hg, ag] of R38) {
  for (const [name, gf, ga] of [[h, hg, ag], [a, ag, hg]] as const) {
    const r = before.find((x) => x.team_id === fdIdFor([name], finalRows))!;
    r.played--; r.goals_for -= gf; r.goals_against -= ga; r.goal_diff -= gf - ga;
    if (gf > ga) { r.won--; r.points -= 3; } else if (gf === ga) r.points -= 1;
  }
}
before.sort((x, y) => y.points - x.points || y.won - x.won || y.goal_diff - x.goal_diff || y.goals_for - x.goals_for).forEach((r, i) => (r.position = i + 1));
const pos = (rows: { team: string; position: number }[], t: string) => rows.find((r) => r.team === t)!.position;
assert.equal(pos(before, "Grêmio"), 18, "antes da rodada o Grêmio estava no Z4");

// jogos do dia no formato da ESPN
const ev = (id: number, h: string, a: string, hg: number | null, ag: number | null, state: "pre" | "in" | "post", clock = "") => ({
  id: String(id), date: "2026-12-03T00:30Z", status: { displayClock: clock },
  competitions: [{ status: { displayClock: clock, type: { state, name: state === "in" ? "STATUS_SECOND_HALF" : state === "post" ? "STATUS_FULL_TIME" : "STATUS_SCHEDULED", completed: state === "post" } },
    competitors: [{ homeAway: "home", team: { shortDisplayName: h }, score: hg == null ? undefined : String(hg) }, { homeAway: "away", team: { shortDisplayName: a }, score: ag == null ? undefined : String(ag) }] }],
}) as never;

// 3) antes de começar: guarda o "antes" e a tabela ao vivo é igual à oficial
let games = roundRows(R38.map(([id, h, a]) => ev(id, h, a, null, null, "pre")), before, new Map());
assert.ok(games.every((g) => g.home_before === 37 && g.away_before === 37));
let t = liveTable(before, games);
assert.deepEqual(t.map((r) => r.team), before.map((r) => r.team));

// 4) ao vivo: placares finais com os jogos ainda rolando -> Grêmio vai para 16º, igual à tabela oficial final
const have = new Map(games.map((g) => [g.id, g]));
games = roundRows(R38.map(([id, h, a, hg, ag]) => ev(id, h, a, hg, ag, "in", "88'")), before, have);
t = liveTable(before, games);
assert.equal(pos(t, "Grêmio"), 16);
assert.deepEqual(t.map((r) => r.team), finalRows.map((r) => r.team), "tabela ao vivo = tabela oficial final");
const gr = t.find((r) => r.is_gremio)!;
assert.equal(gr.points, 44); assert.equal(gr.played, 38); assert.equal(gr.prev_position, 18); assert.ok(gr.live);
assert.equal(gr.playing, "1 x 0 Mirassol · 88'");

// 5) depois que a tabela oficial conta os jogos, não soma de novo
games = games.map((g) => ({ ...g, status: "FINISHED", clock: null }));
t = liveTable(finalRows, games);
assert.equal(t.find((r) => r.is_gremio)!.points, 44, "não conta o jogo duas vezes");
assert.equal(pos(t, "Grêmio"), 16);
// e se a oficial ainda está atrasada, soma o jogo encerrado
t = liveTable(before, games);
assert.equal(t.find((r) => r.is_gremio)!.points, 44);
// jogo visto pela 1ª vez já encerrado (sem "antes"): não soma
const late = roundRows(R38.map(([id, h, a, hg, ag]) => ev(id, h, a, hg, ag, "post")), finalRows, new Map());
assert.ok(late.every((g) => g.home_before == null));

// 6) comentários na timeline
const m: LiveMatch = { id: 401841347, competition: "Brasileirão", home_team: "Grêmio", away_team: "Mirassol", kickoff_at: "2026-12-03T00:30:00Z", status: "IN_PLAY", home_goals: 0, away_goals: 0, details: null };
const cur = (hg: number, ag: number, clock: string, status = "IN_PLAY") => ({ status, home_goals: hg, away_goals: ag, details: { v: 2, events: [], lineups: { home: null, away: null }, attendance: null, stats: { home: null, away: null }, live: { clock, period: 2, state: "in", done: status === "FINISHED", at: "" } } });
// rodada: todos os jogos 0 x 0 (others=false) ou os outros já com o placar final (others=true)
const at = (gr: [number, number], others = false) => R38.map(([id, h, a, hg, ag]) => ev(id, h, a, id === m.id ? gr[0] : others ? hg : 0, id === m.id ? gr[1] : others ? ag : 0, "in", "70'"));
let g2 = roundRows(at([0, 0]), before, have);
let notes = tableNotes(m, cur(0, 0, "70'"), before, g2, null, false);
assert.equal(notes.length, 1); assert.equal(notes[0].text, null, "1ª vez: só guarda o estado");
let last: NoteState = notes[0].state;
assert.equal(last.pos, 18, "0 x 0 em todos os jogos: Grêmio em 18º");
// GOL DO GRÊMIO
g2 = roundRows(at([1, 0]), before, have);
notes = tableNotes(m, cur(1, 0, "75'"), before, g2, last, false);
assert.equal(notes.length, 1);
console.log("  →", notes[0].text);
assert.equal(notes[0].goal, 1); assert.equal(notes[0].min, "75'");
assert.match(notes[0].text!, /^Com esse resultado, o Grêmio passa (Botafogo e Internacional|Internacional e Botafogo) e sobe para 16º, saindo da zona de rebaixamento!$/);
last = notes[0].state;
// mesma situação de novo: nada novo
assert.equal(tableNotes(m, cur(1, 0, "76'"), before, g2, last, false).length, 0);
// gol em outro jogo que muda a posição: Botafogo faz 1 x 0 no Santos e passa o Grêmio
const at2 = R38.map(([id, h, a]) => ev(id, h, a, id === m.id ? 1 : 0, id === 401841346 ? 1 : 0, "in", "80'"));
g2 = roundRows(at2, before, have);
notes = tableNotes(m, cur(1, 0, "80'"), before, g2, last, false);
console.log("  →", notes[0]?.text);
assert.equal(notes.length, 1);
assert.match(notes[0].text!, /^Gol em outro jogo \(Santos 0 x 1 Botafogo\): o Grêmio é ultrapassado por Botafogo e cai para 17º, entrando na zona de rebaixamento\.$/);
last = notes[0].state;
// gol do adversário (1 x 1): cai
g2 = roundRows(at2.map((e) => e), before, have);
notes = tableNotes(m, cur(1, 1, "85'"), before, g2, last, false);
console.log("  →", notes[0]?.text);
assert.equal(notes[0].goal, 2);
assert.match(notes[0].text!, /^Com esse resultado, o Grêmio é ultrapassado por .+ e cai para \d+º\.$/);
last = notes[0].state;
// fim de jogo
notes = tableNotes(m, cur(1, 1, "Encerrado", "FINISHED"), before, g2, last, false);
console.log("  →", notes.at(-1)?.text);
assert.match(notes.at(-1)!.text!, /^Fim de jogo: com o empate em 1 x 1, o Grêmio fica com 42 pontos, em \d+º( \(zona de rebaixamento\))?, com outros jogos da rodada ainda em andamento\.$/);
assert.equal(tableNotes(m, cur(1, 1, "Encerrado", "FINISHED"), before, g2, notes.at(-1)!.state, true).length, 0, "fim só uma vez");
// gol sem mudar de posição
const m2 = { ...m };
g2 = roundRows(at([0, 0], true), before, have);
const s0 = tableNotes(m2, cur(0, 0, "10'"), before, g2, null, false)[0].state;
g2 = roundRows(at([0, 1], true), before, have);
console.log("  →", tableNotes(m2, cur(0, 1, "20'"), before, g2, s0, false)[0].text);

console.log("OK: tabela ao vivo e comentários");
