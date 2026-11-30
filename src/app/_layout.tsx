import { router, Stack } from "expo-router";
import { useEffect } from "react";
import Head from "expo-router/head";
import { StatusBar } from "expo-status-bar";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { openLink } from "../components/ui";
import { listenNotificationTaps } from "../lib/push";
import { SessionProvider } from "../lib/session";
import { SourcesProvider } from "../lib/sources";
import { useTheme } from "../lib/theme";

function FontLink() {
  if (Platform.OS !== "web") return null;
  return (
    <Head>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&display=swap" />
    </Head>
  );
}

const APP_URL = "https://borgesvagnervbs-ux.github.io/APP-GREMIO";

export default function RootLayout() {
  const t = useTheme();
  // app instalado: tocar na notificação abre o jogo/vídeo dentro do app, ou a notícia no site
  useEffect(() => {
    const sub = listenNotificationTaps((url) => (url.startsWith(APP_URL) ? router.push((url.slice(APP_URL.length) || "/inicio") as never) : openLink(url)));
    return () => sub?.remove();
  }, []);
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <SourcesProvider>
          <FontLink />
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
            <Stack.Screen name="conta" options={{ presentation: "modal" }} />
            <Stack.Screen name="jogo/[id]" />
            <Stack.Screen name="estatisticas" />
            <Stack.Screen name="video/[id]" />
          </Stack>
        </SourcesProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
