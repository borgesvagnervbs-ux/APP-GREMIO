// Cartão "Notificações": ativar/desativar e escolher o que avisar.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { DEFAULT_OPTS, currentSubscription, disablePush, enablePush, loadOpts, pushSupport, type PushOpts } from "../lib/push";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { Button, s } from "./ui";

const LABELS: { k: keyof PushOpts; label: string; note: string }[] = [
  { k: "jogo", label: "Jogos do Grêmio", note: "relacionados, escalação, início, intervalo, 2º tempo, gols, cartões e fim" },
  { k: "noticias", label: "Notícias dos seus sites", note: "cada notícia nova sobre o Grêmio" },
  { k: "videos", label: "Vídeos e lives dos seus canais", note: "vídeo novo e quando uma live começa" },
];

export function PushSettings({ compact }: { compact?: boolean }) {
  const t = useTheme();
  const { prefs } = useSession();
  const support = pushSupport();
  const [on, setOn] = useState<boolean | null>(null);
  const [opts, setOpts] = useState<PushOpts>(DEFAULT_OPTS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [hidden, setHidden] = useState(compact); // no Início, o convite some se a pessoa tocar em "Agora não"

  useEffect(() => {
    currentSubscription().then((sub) => setOn(!!sub && Notification.permission === "granted"), () => setOn(false));
    loadOpts().then(setOpts);
    if (compact) AsyncStorage.getItem("td_push_hide").then((v) => setHidden(!!v), () => setHidden(false));
  }, [compact]);
  const hide = () => { setHidden(true); AsyncStorage.setItem("td_push_hide", "1").catch(() => {}); };

  async function save(next: PushOpts, enable = true) {
    setBusy(true); setMsg(null);
    try {
      if (enable) { await enablePush(prefs, next); setOn(true); setMsg("Pronto! Você vai receber os avisos neste aparelho."); }
      else { await disablePush(); setOn(false); setMsg("Notificações desligadas neste aparelho."); }
      setOpts(next);
    } catch (e) { setMsg((e as Error).message); }
    finally { setBusy(false); }
  }

  const box = [s.card, { backgroundColor: t.surface, borderColor: t.line, padding: 14, gap: 10 }];
  const title = <Text style={[s.h3, { color: t.fg }]}>Notificações</Text>;
  if (compact && (hidden || support === "no")) return null;
  if (support === "ios") return <View style={box}>{title}
    <Text style={{ color: t.fg }}>No iPhone, as notificações só funcionam com o app na Tela de Início: toque em Compartilhar (o quadrado com a seta) e depois em “Adicionar à Tela de Início”. Abra o app pelo novo ícone e ative em Minha conta.</Text>
    {compact ? <Pressable onPress={hide} style={{ alignSelf: "flex-end" }}><Text style={{ color: t.blue, fontWeight: "600" }}>Agora não</Text></Pressable> : null}</View>;
  if (support === "no") return compact ? null : <View style={box}>{title}
    <Text style={{ color: t.muted }}>Este navegador não aceita notificações. No Android, abra o app pelo Chrome. Na versão do app das lojas os avisos também vão chegar.</Text></View>;
  if (on === null) return null;
  if (compact && on && !msg) return null;

  return (
    <View style={box}>
      {title}
      {!on ? <Text style={{ color: t.fg }}>Receba aviso de gol, escalação, início e fim dos jogos, e das novidades dos sites e canais que você escolheu.</Text> : null}
      {on ? LABELS.map(({ k, label, note }) => (
        <Pressable key={k} disabled={busy} onPress={() => save({ ...opts, [k]: !opts[k] })} accessibilityRole="switch" accessibilityState={{ checked: opts[k] }}
          style={[s.row, { gap: 12, paddingVertical: 4 }]}>
          <View style={{ width: 44, height: 26, borderRadius: 13, backgroundColor: opts[k] ? t.blue : t.chip, borderWidth: 1, borderColor: opts[k] ? t.blue : t.line, justifyContent: "center", paddingHorizontal: 2 }}>
            <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: "#fff", alignSelf: opts[k] ? "flex-end" : "flex-start" }} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.fg, fontWeight: "600" }}>{label}</Text>
            <Text style={{ color: t.muted, fontSize: 12 }}>{note}</Text>
          </View>
        </Pressable>)) : null}
      {msg ? <Text style={{ color: t.fg, fontSize: 13 }}>{msg}</Text> : null}
      <Button label={busy ? "Aguarde..." : on ? "Desligar notificações" : "Ativar notificações"} ghost={on} disabled={busy} onPress={() => save(opts, !on)} />
      {compact && !on ? <Pressable onPress={hide} style={{ alignSelf: "center" }}><Text style={{ color: t.blue, fontWeight: "600" }}>Agora não</Text></Pressable> : null}
    </View>
  );
}
