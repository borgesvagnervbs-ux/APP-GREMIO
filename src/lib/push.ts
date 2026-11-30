// Notificações no celular. Por enquanto pela versão web (Web Push): Android no Chrome e, no iPhone,
// depois de "Adicionar à Tela de Início". O servidor (coletor) envia os avisos para quem se inscreveu.
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { callServer, type Prefs } from "./data";

/** Chave pública das notificações (a privada fica só no servidor). */
const VAPID_PUBLIC = "BB8L6lCqYJFZe3v0LkCd9GBZQJ-fR0_c4UGmO4qaiC12ZuRKOQxBXpg7mAiFTCusTqE323fiZI8tc66YZDrXvb0";
const BASE = String((Constants.expoConfig?.experiments as { baseUrl?: string } | undefined)?.baseUrl ?? "").replace(/\/$/, "");
const K_OPTS = "td_push_opts";

export type PushOpts = { noticias: boolean; videos: boolean; jogo: boolean };
export const DEFAULT_OPTS: PushOpts = { noticias: true, videos: true, jogo: true };

/** "ok" = dá para ativar; "ios" = iPhone/iPad fora da Tela de Início; "no" = este navegador não aceita. */
export function pushSupport(): "ok" | "ios" | "no" {
  if (Platform.OS !== "web" || typeof window === "undefined" || typeof navigator === "undefined") return "no";
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  const has = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (ios && !standalone) return "ios";
  return has ? "ok" : "no";
}

function keyBytes(b64: string) {
  const t = b64.replace(/-/g, "+").replace(/_/g, "/"); const p = t + "=".repeat((4 - (t.length % 4)) % 4);
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
}

async function registration() {
  return (await navigator.serviceWorker.getRegistration(`${BASE}/`)) ?? null;
}
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== "ok") return null;
  const r = await registration();
  return r ? r.pushManager.getSubscription() : null;
}
export async function loadOpts(): Promise<PushOpts> {
  try { const v = await AsyncStorage.getItem(K_OPTS); return v ? { ...DEFAULT_OPTS, ...JSON.parse(v) } : DEFAULT_OPTS; } catch { return DEFAULT_OPTS; }
}

/** Pede permissão, inscreve este aparelho e manda ao servidor as fontes escolhidas e os tipos de aviso. */
export async function enablePush(prefs: Prefs | null, opts: PushOpts): Promise<void> {
  if (pushSupport() !== "ok") throw new Error("Este navegador não aceita notificações.");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("As notificações foram bloqueadas. Para liberar, toque no cadeado ao lado do endereço do site (ou nas configurações do celular) e permita notificações.");
  const r = (await registration()) ?? (await navigator.serviceWorker.register(`${BASE}/sw.js`, { scope: `${BASE}/` }));
  await navigator.serviceWorker.ready;
  const sub = (await r.pushManager.getSubscription()) ?? (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) }));
  await callServer("inscrever", { ...sub.toJSON(), sites: prefs?.sites ?? [], channels: prefs?.channels ?? [], opts });
  try { await AsyncStorage.setItem(K_OPTS, JSON.stringify(opts)); } catch { /* sem armazenamento */ }
}

export async function disablePush(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  await callServer("desinscrever", { endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}

/** Quando o torcedor troca sites/canais, avisa o servidor (se as notificações estiverem ligadas). */
export async function syncPush(prefs: Prefs | null): Promise<void> {
  const sub = await currentSubscription();
  if (sub) await callServer("inscrever", { ...sub.toJSON(), sites: prefs?.sites ?? [], channels: prefs?.channels ?? [], opts: await loadOpts() });
}
