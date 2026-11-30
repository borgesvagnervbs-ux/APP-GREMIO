// Moldura comum das abas: rolagem com "puxar para atualizar" e botão da conta.
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState, type ReactNode } from "react";
import { Modal, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { isSubscribed } from "../lib/push";
import { PushSettings } from "./push";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";
import { s } from "./ui";

export function AccountButton() {
  const { name } = useSession();
  return (
    <Pressable onPress={() => router.push("/conta")} accessibilityRole="button" accessibilityLabel="Minha conta"
      style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: "#0a1a2c", fontWeight: "800", fontSize: 16 }}>{(name || "T").slice(0, 1).toUpperCase()}</Text>
    </Pressable>
  );
}

/** Sininho no alto do app: abre a janela para ligar/desligar as notificações e escolher o que avisar. */
export function NotifyBell() {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(false);
  useEffect(() => { if (!open) isSubscribed().then(setOn, () => setOn(false)); }, [open]);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={on ? "Notificações ligadas" : "Ativar notificações"}
        style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={on ? "notifications" : "notifications-outline"} size={20} color="#0a1a2c" />
        {on ? <View style={{ position: "absolute", top: 7, right: 8, width: 8, height: 8, borderRadius: 4, backgroundColor: t.blue, borderWidth: 1, borderColor: "#fff" }} /> : null}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "center", padding: 16 }}>
          <Pressable onPress={() => {}} style={{ width: "100%", maxWidth: 480, alignSelf: "center", gap: 8 }}>
            <PushSettings />
            <Pressable onPress={() => setOpen(false)} accessibilityRole="button" style={{ alignSelf: "center", paddingVertical: 10, paddingHorizontal: 24, borderRadius: 20, backgroundColor: "#fff" }}>
              <Text style={{ color: "#0a1a2c", fontWeight: "700" }}>Fechar</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** Botões do canto direito do cabeçalho: sininho das notificações e a conta. */
export function HeaderActions() {
  return <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><NotifyBell /><AccountButton /></View>;
}

export function Scroll({ refreshing, onRefresh, children }: { refreshing: boolean; onRefresh: () => void; children: ReactNode }) {
  const t = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.blue} colors={[t.blue]} />}>
      <View style={[s.wrap, { gap: 10 }]}>{children}</View>
    </ScrollView>
  );
}
