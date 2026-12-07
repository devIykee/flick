import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ToastProvider } from "@/components/toast";
import { WalletProvider } from "@/components/WalletProvider";
import { BalanceProvider } from "@/components/balance-provider";
import { HandlesProvider } from "@/components/handles-provider";
import { SettingsProvider } from "@/components/settings-provider";

import { THEME_BOOT_SCRIPT } from "@/lib/themes";

import "./globals.css";

export const metadata: Metadata = {
  title: "flick",
  applicationName: "flick",
  appleWebApp: {
    capable: true,
    title: "flick",
    statusBarStyle: "black-translucent",
  },
  formatDetection: { telephone: false, email: false, address: false },
  icons: {
    icon: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#FAF9F6",
  colorScheme: "light dark",
};

/** Root document shell. Holds no UI of its own so every screen owns its safe-area handling. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The boot script may update data-theme before React hydrates.
    <html lang="en" data-theme="medium" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        {/* `appleWebApp.capable` makes Next emit only the unprefixed tag; iOS before 16.4 keys
            standalone mode off this prefixed one. */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        {/* Satoshi via the Fontshare API: its licence allows that, but bans committing the files to
            a public repo. One variable file covers every weight the spec uses. */}
        <link rel="preconnect" href="https://api.fontshare.com" />
        <link rel="preconnect" href="https://cdn.fontshare.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href="https://api.fontshare.com/v2/css?f[]=satoshi@1&display=swap" />
      </head>
      <body>
        <WalletProvider>
          <BalanceProvider>
            <SettingsProvider>
              <HandlesProvider>
                <ToastProvider>{children}</ToastProvider>
              </HandlesProvider>
            </SettingsProvider>
          </BalanceProvider>
        </WalletProvider>
      </body>
    </html>
  );
}
