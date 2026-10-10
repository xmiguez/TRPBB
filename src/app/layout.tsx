import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { RegisterServiceWorker } from "@/components/register-service-worker";
import { ThemeColor } from "@/components/theme-color";
import { ThemeProvider } from "@/components/theme-provider";
import { BROWSER_CHROME } from "@/lib/browser-chrome";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TRPBB",
  description:
    "Consulta líneas, empresas y recorridos del transporte público en el Gran Concepción. ",
  appleWebApp: { capable: true, title: "TRPBB", statusBarStyle: "black-translucent" },
  icons: { apple: "/pwa-icon/180" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: BROWSER_CHROME.light },
    { media: "(prefers-color-scheme: dark)", color: BROWSER_CHROME.dark },
  ],
  viewportFit: "cover",
  interactiveWidget: "resizes-visual",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="es"
      className={`${geistSans.variable} h-full overflow-hidden antialiased`}
      suppressHydrationWarning
    >
      <body className="h-full overflow-hidden bg-background font-sans text-foreground antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
          storageKey="trpbb-theme"
        >
          <ThemeColor />
          {children}
        </ThemeProvider>
        <RegisterServiceWorker />
        <Analytics />
      </body>
    </html>
  );
}
