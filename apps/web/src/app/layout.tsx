import type { Metadata, Viewport } from "next";
import "./globals.css";
import { WalletProvider } from "@/components/WalletProvider";

export const metadata: Metadata = {
  title: "flick",
  description: "swipe to trade perps and predictions on solana",
  appleWebApp: {
    capable: true,
    title: "flick",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0A0A0B",
};

/** Root layout enforcing iOS safe-area PWA polish and Solana Wallet Adapter context. */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="bg-[#0A0A0B] text-[#F5F5F5] overflow-hidden">
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
