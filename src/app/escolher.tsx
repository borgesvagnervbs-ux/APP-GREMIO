// Primeiro acesso: escolher 5 sites e 5 canais (entre os 20 mais populares ou buscando outros pelo nome).
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { addSource, searchSources, type Found } from "../lib/data";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, DISPLAY, Header, Loading, s } from "../components/ui";
import { prefsReady, useSession } from "../lib/session";
import { useSources } from "../lib/sources";
import { useTheme } from "../lib/theme";

const MAX = 5;

function subs(n: number | null) {
  if (!n) return null;
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(".", ",")} mi inscritos` : `${Math.round(n / 1000)} mil inscritos`;
}

export default function Escolher() {
  const t = useTheme(); const ins = useSafeAreaInsets();
  const { prefs, savePrefs } = useSession();
  const { sources, error, retry, add } = useSources();
  const [step, setStep] = useState<1 | 2>(1);
  const [sites, setSites] = useState<string[]>(prefs?.sites ?? []);
  const [channels, setChannels] = useState<string[]>(prefs?.channels ?? []);
  // se a tela abrir antes das escolhas salvas carregarem, preenche quando chegarem
  useEffect(() => { if (prefs) { setSites((c) => (c.length ? c : prefs.sites)); setChannels((c) => (c.length ? c : prefs.channels)); } }, [prefs]);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const isSites = step === 1;
  const kind = isSites ? "site" : "canal";
  const top = sources.filter((x) => x.kind === kind && !x.custom).sort((a, b) => a.rank - b.rank).slice(0, 20);
  // fontes achadas pela busca e já escolhidas aparecem junto, no fim da lista
  const extras = sources.filter((x) => x.kind === kind && !top.includes(x) && (isSites ? sites : channels).includes(x.id));
  const list = [...top, ...extras];
  const chosen = isSites ? sites : channels;
  const setChosen = isSites ? setSites : setChannels;
  const full = chosen.length >= MAX;

  function toggle(id: string) {
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < MAX ? [...c, id] : c));
  }
  async function next() {
    if (isSites) return setStep(2);
    setSaving(true); setErr(null);
    try { await savePrefs({ sites, channels }); router.replace("/inicio"); }
    catch (e) { setErr("Não foi possível salvar: " + (e as Error).message); }
    finally { setSaving(false); }
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Header title={isSites ? "Escolha 5 sites" : "Escolha 5 canais"}
        subtitle={isSites ? "Você vai ver as notícias dos 5 sites que escolher" : "Você vai ver os vídeos e lives dos 5 canais que escolher"}
        right={<View style={{ alignItems: "center", gap: 6 }}>
          <View style={[s.row, { gap: 6 }]}>
            <View style={[st.step, { backgroundColor: "#fff" }]} /><View style={[st.step, { backgroundColor: isSites ? "rgba(255,255,255,0.3)" : "#fff" }]} />
          </View>
          <Text style={{ color: "#fff", fontSize: 12, fontWeight: "600" }}>Passo {isSites ? 1 : 2} de 2</Text>
        </View>} />

      {!list.length ? <Loading error={error} onRetry={retry} /> :
        <ScrollView contentContainerStyle={{ paddingVertical: 16, paddingBottom: 110 }}>
          <View style={[s.wrap, st.grid]}>
            {list.map((src, i) => {
              const on = chosen.includes(src.id);
              const off = full && !on;
              const extra = !isSites ? subs(src.yt_subscribers) : null;
              return (
                <Pressable key={src.id} onPress={() => toggle(src.id)} disabled={off} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: off }}
                  style={[st.pick, { backgroundColor: t.surface, borderColor: on ? t.blue : t.line, opacity: off ? 0.45 : 1 }]}>
                  <Text style={[st.rank, { color: t.muted }]}>{i + 1}º</Text>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: t.fg, fontWeight: "600", fontSize: 14 }}>{src.name}</Text>
                    <Text style={{ color: t.muted, fontSize: 11 }}>{extra ?? (isSites ? "site" : "canal")}</Text>
                  </View>
                  <View style={[st.check, { borderColor: on ? t.blue : t.line, backgroundColor: on ? t.blue : "transparent" }]}>
                    {on ? <Text style={{ color: t.blueInk, fontSize: 12, fontWeight: "700" }}>✓</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <SearchBox key={kind} tipo={kind} full={full} chosen={chosen} onPick={async (f) => {
            const id = f.exists_id ?? (await addSource(f)).id;
            if (!f.exists_id) await add();
            setChosen((c) => (c.includes(id) ? c : c.length < MAX ? [...c, id] : c));
          }} />
        </ScrollView>}

      <View style={[st.foot, { backgroundColor: t.surface, borderTopColor: t.line, paddingBottom: ins.bottom + 12 }]}>
        {err ? <Text style={[s.wrap, { color: t.fg, marginBottom: 8 }]}>{err}</Text> : null}
        <View style={[s.wrap, s.row, { gap: 12 }]}>
          {(!isSites || prefsReady(prefs)) ? <View style={{ width: 96 }}><Button label="Voltar" ghost onPress={() => (isSites ? router.replace("/inicio") : setStep(1))} /></View> : null}
          <Text style={[st.count, { color: t.fg }]}>{chosen.length}/{MAX}</Text>
          <View style={{ flex: 1 }}><Button label={saving ? "Salvando..." : isSites ? "Continuar" : "Começar"} onPress={next} disabled={chosen.length !== MAX || saving} /></View>
        </View>
      </View>
    </View>
  );
}

/** "Não achou?": busca outros sites (pelo nome ou endereço) e canais do YouTube (pelo nome ou link). */
function SearchBox({ tipo, full, chosen, onPick }: { tipo: "site" | "canal"; full: boolean; chosen: string[]; onPick: (f: Found) => Promise<void> }) {
  const t = useTheme();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [res, setRes] = useState<Found[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const site = tipo === "site";
  async function go() {
    if (q.trim().length < 2) return;
    setBusy(true); setErr(null);
    try { setRes(await searchSources(tipo, q)); } catch (e) { setErr((e as Error).message); setRes(null); }
    finally { setBusy(false); }
  }
  async function pick(f: Found) {
    const k = f.domain ?? f.channel_id ?? f.name;
    setAdding(k); setErr(null);
    try { await onPick(f); } catch (e) { setErr("Não foi possível adicionar: " + (e as Error).message); }
    finally { setAdding(null); }
  }
  return (
    <View style={[s.wrap, { marginTop: 22, gap: 10 }]}>
      <Text style={[s.h3, { color: t.fg }]}>{site ? "Não achou o seu site?" : "Não achou o seu canal?"}</Text>
      <Text style={{ color: t.muted, fontSize: 13 }}>{site ? "Digite o nome do site ou o endereço (ex.: correiodopovo.com.br)." : "Digite o nome do canal ou cole o link dele no YouTube (ex.: youtube.com/@canal)."}</Text>
      <View style={[s.row, { gap: 8 }]}>
        <TextInput value={q} onChangeText={setQ} onSubmitEditing={go} placeholder={site ? "Nome ou endereço do site" : "Nome ou link do canal"} placeholderTextColor={t.muted}
          returnKeyType="search" autoCapitalize="none" autoCorrect={false} accessibilityLabel="Buscar"
          style={{ flex: 1, borderWidth: 1, borderColor: t.line, backgroundColor: t.surface, color: t.fg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15 }} />
        <View style={{ width: 96 }}><Button label={busy ? "..." : "Buscar"} onPress={go} disabled={busy || q.trim().length < 2} /></View>
      </View>
      {err ? <Text style={{ color: t.fg }}>{err}</Text> : null}
      {res && !res.length ? <Text style={{ color: t.muted }}>Nada encontrado. Tente outro nome{site ? " ou o endereço do site" : " ou cole o link do canal"}.</Text> : null}
      {res?.map((f) => {
        const k = f.domain ?? f.channel_id ?? f.name;
        const on = !!f.exists_id && chosen.includes(f.exists_id);
        return (
          <View key={k} style={[s.row, { gap: 10, padding: 10, borderRadius: 12, borderWidth: 1.5, borderColor: on ? t.blue : t.line, backgroundColor: t.surface }]}>
            {f.thumb ? <Image source={{ uri: f.thumb }} style={{ width: 32, height: 32, borderRadius: 16 }} /> : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: t.fg, fontWeight: "600" }} numberOfLines={1}>{f.name}</Text>
              <Text style={{ color: t.muted, fontSize: 11 }} numberOfLines={1}>{f.subs ? `${subs(f.subs)} · ` : ""}{f.detail ?? ""}</Text>
            </View>
            {adding === k ? <ActivityIndicator color={t.blue} /> : on ? <Text style={{ color: t.blue, fontWeight: "700" }}>✓ Escolhido</Text>
              : <Pressable disabled={full} onPress={() => pick(f)} accessibilityRole="button" style={{ opacity: full ? 0.45 : 1, backgroundColor: t.blue, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 }}>
                  <Text style={{ color: t.blueInk, fontWeight: "700" }}>Escolher</Text></Pressable>}
          </View>);
      })}
      {full && res?.length ? <Text style={{ color: t.muted, fontSize: 12 }}>Você já escolheu 5. Para trocar, desmarque um acima.</Text> : null}
    </View>
  );
}

const st = StyleSheet.create({
  step: { width: 22, height: 4, borderRadius: 2 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pick: { flexBasis: "48%", flexGrow: 1, flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 12, borderWidth: 1.5 },
  rank: { fontFamily: DISPLAY, fontWeight: "700", fontSize: 16, width: 26 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  foot: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopWidth: 1, paddingTop: 12 },
  count: { fontFamily: DISPLAY, fontWeight: "700", fontSize: 20 },
});
