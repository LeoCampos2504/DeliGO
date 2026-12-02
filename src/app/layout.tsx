import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import { ThemeProvider } from "@/providers/theme-provider";
import { QueryProvider } from "@/providers/query-provider";
import { RealtimeProvider } from "@/providers/realtime-provider";
import { ChatProvider } from "@/providers/chat-provider";
import { ServiceWorkerRegistration } from "@/components/shared/sw-registration";
import { InstallPrompt } from "@/components/shared/install-prompt";
import { DynamicManifest } from "@/components/shared/dynamic-manifest";
import { PermissionPrompt } from "@/components/shared/permission-prompt";
import { IOSKeyboardFix } from "@/components/pwa/ios-keyboard-fix";
import { IOSViewportDebugPanel } from "@/components/pwa/ios-viewport-debug-panel";
import { Toaster } from "sonner";

// Nunito local (misma versión 3.602 que servía Google Fonts; ver fonts/nunito/ORIGEN.md): el build ya no descarga
// fuentes. Un único archivo variable con las mismas 7 caras de peso (300–900) que declaraba next/font/google
// (next/font exige valores literales).
const nunito = localFont({
  variable: "--font-nunito",
  src: [
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "300", style: "normal" },
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "400", style: "normal" },
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "500", style: "normal" },
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "600", style: "normal" },
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "700", style: "normal" },
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "800", style: "normal" },
    { path: "./fonts/nunito/Nunito-Variable.woff2", weight: "900", style: "normal" },
  ],
});

export const viewport: Viewport = {
  themeColor: "#FB8C00",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  interactiveWidget: "resizes-content",
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: "DeliGO - Pedí lo que quieras",
  description:
    "DeliGO: Pedí comida, ropa y más a tu puerta. La plataforma de delivery y comercio local más rápida.",
  keywords: [
    "DeliGO",
    "delivery",
    "comida",
    "pedidos",
    "restaurantes",
    "comercio local",
    "Argentina",
  ],
  authors: [{ name: "DeliGO" }],
  // NOTE: No hardcoded `manifest` here. The DynamicManifest component sets
  // the correct <link rel="manifest"> per route (cliente on "/", negocio on
  // "/negocio", salon on "/s/[token]", etc.). Hardcoding the cliente manifest
  // here caused Chrome to evaluate EVERY page as the cliente PWA, so once the
  // cliente was installed (scope "/"), Chrome suppressed the install prompt
  // for negocio/repartidor/salon/etc. and offered "Open DeliGO" instead.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icon-cliente-192x192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/icon-cliente-192x192.png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "DeliGO",
  },
  openGraph: {
    title: "DeliGO - Pedí lo que quieras",
    description: "La plataforma de delivery y comercio local más rápida.",
    siteName: "DeliGO",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "DeliGO - Pedí lo que quieras",
    description: "La plataforma de delivery y comercio local más rápida.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <body className={`${nunito.variable} font-sans antialiased bg-background text-foreground`}>
        <ThemeProvider>
          <QueryProvider>
            <RealtimeProvider>
              <div className="min-h-dvh flex flex-col">
                <main className="flex-1">{children}</main>
              </div>
              <DynamicManifest />
              <IOSKeyboardFix />
              <IOSViewportDebugPanel />
              <ChatProvider />
              <ServiceWorkerRegistration />
              <InstallPrompt />
              <PermissionPrompt />
              <Toaster
                position="top-center"
                richColors
                closeButton
                toastOptions={{
                  duration: 3000,
                }}
              />
            </RealtimeProvider>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
