// Testes do modo ao vivo, dos avisos, das notificações (criptografia Web Push) e da busca de fontes.
// Rodar: node --experimental-strip-types teste_avisos.ts
import assert from "node:assert/strict";
import * as nc from "node:crypto";
import { encryptPush, vapidAuth, matchAlerts, liveFromSummary, itemAlerts, alertsFor, messagesFor, sitesFromGoogle, domainOf, sitesThisRun, runLive, sendPending, periodType } from "./index.ts";

// ---------- criptografia: decifra com uma implementação independente (node:crypto) ----------
{
  const ua = nc.createECDH("prime256v1"); ua.generateKeys();
  const auth = nc.randomBytes(16);
  const b64u = (b: Buffer) => b.toString("base64url");
  const msg = JSON.stringify({ title: "GOL DO GRÊMIO! ⚽", body: "23' Braithwaite" });
  const enc = Buffer.from(await encryptPush(new TextEncoder().encode(msg), b64u(ua.getPublicKey()), b64u(auth)));
  const salt = enc.subarray(0, 16), rs = enc.readUInt32BE(16), idlen = enc[20], keyid = enc.subarray(21, 21 + idlen), ct = enc.subarray(21 + idlen);
  assert.equal(rs, 4096); assert.equal(idlen, 65);
  const shared = ua.computeSecret(keyid);
  const ikm = Buffer.from(nc.hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), keyid]), 32));
  const cek = Buffer.from(nc.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(nc.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const dec = nc.createDecipheriv("aes-128-gcm", cek, nonce); dec.setAuthTag(ct.subarray(ct.length - 16));
  const plain = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()]);
  assert.equal(plain[plain.length - 1], 2, "delimitador do último bloco");
  assert.equal(plain.subarray(0, -1).toString(), msg, "mensagem decifrada igual à original");

  const kp = nc.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = kp.privateKey.export({ format: "jwk" });
  const h = await vapidAuth("https://fcm.googleapis.com/fcm/send/abc", jwk as JsonWebKey, Date.parse("2026-11-30T12:00:00Z"));
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/)!;
  const [hd, bd, sig] = t.split(".");
  assert.equal(JSON.parse(Buffer.from(bd, "base64url").toString()).aud, "https://fcm.googleapis.com");
  assert.ok(nc.verify("sha256", Buffer.from(`${hd}.${bd}`), { key: kp.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")), "assinatura VAPID válida");
  assert.equal(Buffer.from(k, "base64url").length, 65);
  console.log("ok criptografia");
}

// ---------- jogo ao vivo ----------
const m = { id: 7, competition: "Brasileirão", home_team: "Grêmio", away_team: "Mirassol", kickoff_at: "2026-12-03T00:30:00Z", status: "IN_PLAY", home_goals: 0, away_goals: 0, details: null };
const summary = (state: string, name: string, clock: string, events: any[], scores = ["1", "1"]) => ({
  header: { competitions: [{ status: { displayClock: clock, period: 2, type: { state, name, completed: state === "post" } },
    competitors: [{ homeAway: "home", score: scores[0], team: { id: "6273", displayName: "Grêmio" } }, { homeAway: "away", score: scores[1], team: { id: "9", displayName: "Mirassol" } }] }] },
  keyEvents: events,
  rosters: [{ homeAway: "home", team: { id: "6273" }, formation: "4-3-3", roster: [{ jersey: "1", starter: true, athlete: { displayName: "Tiago Volpi" }, position: { abbreviation: "G" } }] }],
});
const ath = (n: string) => ({ athlete: { displayName: n } });
const evs = [
  { type: { text: "Kickoff", type: "kickoff" }, clock: { displayValue: "" } },
  { type: { text: "Goal", type: "goal" }, clock: { displayValue: "12'" }, team: { id: "6273" }, participants: [ath("Braithwaite")] },
  { type: { text: "Yellow Card", type: "yellow-card" }, clock: { displayValue: "30'" }, team: { id: "9" }, participants: [ath("Fulano")] },
  { type: { text: "Halftime", type: "halftime" }, clock: { displayValue: "45'+2'" } },
  { type: { text: "Start 2nd Half", type: "start-2nd-half" }, clock: { displayValue: "45'" } },
  { type: { text: "Own Goal", type: "own-goal" }, clock: { displayValue: "60'" }, team: { id: "9" }, participants: [ath("Kannemann")] },
];
const live = liveFromSummary(summary("in", "STATUS_SECOND_HALF", "61'", evs) as any);
assert.equal(live.status, "IN_PLAY"); assert.equal(live.home_goals, 1); assert.equal(live.details.live!.clock, "61'");
assert.deepEqual(live.details.events.map((e) => e.type), ["inicio", "gol", "amarelo", "intervalo", "segundo_tempo", "contra"]);
let al = matchAlerts(m, live);
assert.deepEqual(al.map((a) => a.title), ["Escalação do Grêmio confirmada", "Começou o jogo!", "Fim do 1º tempo", "Começou o 2º tempo", "GOL DO GRÊMIO! ⚽", "Cartão amarelo", "Gol do Mirassol"]);
assert.equal(al[4].body, "12' Braithwaite · Grêmio 1 x 1 Mirassol");
assert.equal(al[6].body, "60' Kannemann (contra) · Grêmio 1 x 1 Mirassol");
const ht = liveFromSummary(summary("in", "STATUS_HALFTIME", "45'", evs.slice(0, 3), ["1", "0"]) as any);
assert.equal(ht.status, "PAUSED"); assert.equal(ht.details.live!.clock, "Intervalo");
const end = liveFromSummary(summary("post", "STATUS_FULL_TIME", "90'", evs) as any);
assert.equal(end.status, "FINISHED"); assert.equal(end.details.live!.done, true);
assert.ok(matchAlerts(m, end).some((a) => a.key === "m7:fim" && a.body === "Grêmio 1 x 1 Mirassol"));
const pre = liveFromSummary(summary("pre", "STATUS_SCHEDULED", "0'", []) as any);
assert.equal(pre.home_goals, null); assert.deepEqual(matchAlerts(m, pre).map((a) => a.key), ["m7:escalacao"], "antes do jogo: só escalação");
assert.equal(periodType("end-regular-time"), "fim_tempo");
console.log("ok jogo ao vivo");

// ---------- avisos de notícias/vídeos/lives ----------
const now = new Date("2026-12-02T15:00:00Z");
const it = (id: string, source_id: string, kind: string, title: string, mins: number, extra = {}) =>
  ({ id, source_id, kind, title, url: "https://x/" + id, image_url: null, summary: null, published_at: new Date(now.getTime() - mins * 60000).toISOString(), ...extra }) as any;
const items = [it("n1", "oficial", "noticia", "Relacionados para enfrentar o Mirassol", 10), it("n2", "ge", "noticia", "Grêmio treina", 600),
  it("v_a", "bage", "video", "Resenha", 20, { yt_video_id: "a" }), it("v_b", "bage", "live", "AO VIVO", 5, { live_status: "live", yt_video_id: "b" }), it("n3", "ge", "noticia", "Velha conhecida", 5)];
const srcs = [{ id: "oficial", name: "Site oficial", gremio_only: true }, { id: "ge", name: "ge" }, { id: "bage", name: "Bagé TV", gremio_only: true }] as any;
const ia = itemAlerts(items, new Set(["n1", "n2", "v_a", "v_b"]), srcs, now, { id: 7, kickoff_at: "2026-12-03T00:30:00Z" });
assert.deepEqual(ia.map((a) => a.key), ["n:n1", "m7:relacionados", "v:v_a", "l:v_b"], "notícia antiga (n2) e já vista (n3) não avisam");
const sub = { id: "s", kind: "web", endpoint: "", p256dh: "", auth: "", sites: ["ge"], channels: ["bage"], opts: { noticias: true, videos: true, jogo: true } } as any;
const stored = ia.map((a, i) => ({ ...a, id: i, created_at: "" }));
assert.deepEqual(alertsFor(sub, stored).map((a) => a.key), ["m7:relacionados", "v:v_a", "l:v_b"], "notícia do site oficial não vai para quem não escolheu");
assert.deepEqual(alertsFor({ ...sub, opts: { jogo: false } }, stored).map((a) => a.key), ["v:v_a", "l:v_b"]);
const many = Array.from({ length: 5 }, (_, i) => ({ key: "n:" + i, kind: "noticia", title: "ge", body: "Notícia " + i, id: i, created_at: "" })) as any;
assert.deepEqual(messagesFor(many).map((x) => x.title), ["5 novidades das suas fontes"]);
console.log("ok avisos");

// ---------- busca de sites ----------
const XML = `<rss><channel><item><title>a</title><source url="https://www.correiodopovo.com.br">Correio do Povo</source></item>
<item><title>b</title><source url="https://gzh.clicrbs.com.br">GZH</source></item><item><title>c</title><source url="https://gzh.clicrbs.com.br">GZH</source></item></channel></rss>`;
assert.deepEqual(sitesFromGoogle(XML, "correio povo").map((f) => f.domain), ["correiodopovo.com.br", "gzh.clicrbs.com.br"]);
assert.equal(domainOf("https://www.Exemplo.com.br/esportes"), "exemplo.com.br"); assert.equal(domainOf("Correio do Povo"), null);
const many6 = Array.from({ length: 9 }, (_, i) => ({ id: "x" + i, kind: "site", custom: true, last_run_at: `2026-12-0${i + 1}` })) as any;
assert.deepEqual(sitesThisRun([{ id: "ge", kind: "site" }, ...many6] as any).map((s) => s.id), ["ge", "x0", "x1", "x2", "x3", "x4", "x5"], "extras em rodízio");
console.log("ok busca");

// ---------- modo ao vivo completo (banco e ESPN simulados) ----------
{
  const posts: Record<string, any[]> = {}; const patches: any[] = []; let sent = 0;
  const ua = nc.createECDH("prime256v1"); ua.generateKeys();
  const kp = nc.generateKeyPairSync("ec", { namedCurve: "P-256" });
  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    const u = new URL(url); const ok = (b: any) => new Response(JSON.stringify(b), { status: 200 });
    if (u.host === "db.test") {
      const t = u.pathname.split("/").pop()!; const meth = init.method ?? "GET";
      if (t === "matches" && meth === "GET") return ok([{ ...m, details: { live: { done: false } } }, { ...m, id: 8, status: "FINISHED", details: { live: { done: true } } }]);
      if (t === "alerts" && meth === "GET") return ok((posts.alerts ?? []).filter((a) => !a.sent_at).map((a, i) => ({ id: i + 1 })));
      if (t === "alerts" && meth === "PATCH") { assert.match(u.search, /sent_at=is.null/); return ok((posts.alerts ?? []).filter((a) => !a.sent_at).map((a, i) => ({ ...a, id: i + 1, created_at: "" }))); }
      if (t === "push_subs" && meth === "GET") return ok([{ id: "s1", kind: "web", endpoint: "https://push.test/abc", p256dh: ua.getPublicKey().toString("base64url"), auth: nc.randomBytes(16).toString("base64url"), sites: [], channels: [], opts: { jogo: true } }]);
      if (meth === "PATCH") { patches.push([u.search, JSON.parse(init.body)]); return new Response(null, { status: 204 }); }
      if (meth === "POST") { assert.match(init.headers.prefer, /ignore-duplicates/); (posts[t] ??= []).push(...JSON.parse(init.body)); return new Response(null, { status: 201 }); }
    }
    if (u.host === "site.api.espn.com") { assert.equal(u.searchParams.get("event"), "7", "jogo já encerrado e conferido não é consultado"); return ok(summary("in", "STATUS_SECOND_HALF", "61'", evs)); }
    if (u.host === "push.test") { assert.equal(init.headers["content-encoding"], "aes128gcm"); assert.match(init.headers.authorization, /^vapid t=/); sent++; return new Response(null, { status: 201 }); }
    throw new Error("URL inesperada: " + url);
  };
  const env = { SUPABASE_URL: "https://db.test", SUPABASE_SERVICE_ROLE_KEY: "k", VAPID_PRIVATE_JWK: JSON.stringify(kp.privateKey.export({ format: "jwk" })) };
  const r = await runLive(env as any, new Date("2026-12-03T01:35:00Z"));
  assert.equal(r["7"], "IN_PLAY 1x1 61'");
  assert.ok(patches.some(([q, p]) => q === "?id=eq.7" && p.status === "IN_PLAY" && p.details.live.clock === "61'"));
  assert.equal(posts.alerts.length, 7);
  assert.equal(sent, 7, "um push para cada aviso do jogo");
  assert.match(String(r.avisos), /7 avisos, 7 notificações enviadas/);
  console.log("ok modo ao vivo");
}
console.log("OK: todos os testes de avisos passaram.");
