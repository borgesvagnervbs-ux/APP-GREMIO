// Quais lives estão narrando o jogo do Grêmio (sem dependências: dá para testar com node).
type Live = { source_id: string; title: string; live_status: string | null; live_starts_at: string | null };
type Game = { home_team: string; away_team: string; kickoff_at: string };

/** Canais que só falam do Grêmio: uma "jornada" deles no dia do jogo é a narração do jogo. */
const GREMIO_CHANNELS = new Set(["gremiotv", "bage", "ccd", "careca", "oficial"]);
const plain = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** A live está narrando este jogo? Precisa estar no ar, ter começado no dia do jogo (até 12 h antes) e o título
 *  citar o jogo: "Grêmio x Mirassol", "Mirassol x Grêmio", "Jornada do Grêmio", "narração"...
 *  Pré-jogo, pós-jogo, coletiva e melhores momentos ficam de fora. */
export function narratesMatch(l: Live, m: Game, now = Date.now()): boolean {
  if (l.live_status !== "live") return false;
  const kick = Date.parse(m.kickoff_at);
  if (now > kick + 4 * 3600_000) return false;
  if (l.live_starts_at && Date.parse(l.live_starts_at) < kick - 12 * 3600_000) return false;
  const t = plain(l.title);
  if (/pre[ -]?jogo|pos[ -]?jogo|coletiva|entrevista|melhores momentos|gols de|resumo|bastidores/.test(t)) return false;
  const gremio = /gremio|tricolor|imortal/.test(t) || GREMIO_CHANNELS.has(l.source_id);
  if (!gremio) return false;
  const rival = plain(/gr[eê]mio/i.test(m.home_team) ? m.away_team : m.home_team);
  const words = rival.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !["clube", "esporte", "sport", "club", "futebol"].includes(w));
  if (/internacional/.test(rival)) words.push("inter", "gre-nal", "grenal");
  if (words.some((w) => t.includes(w))) return true;          // Grêmio x Mirassol / Mirassol x Grêmio
  return /jornada|narra|transmiss/.test(t);                       // "Jornada do Grêmio", "narração ao vivo"
}
