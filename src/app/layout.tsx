import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { Toaster } from "sonner";
import { BRAND } from "@/config/brand";
import "./globals.css";

const display = localFont({
  src: [{ path: "../fonts/MDNichrome-Bold.woff", weight: "700", style: "normal" }],
  variable: "--font-display",
  display: "swap",
});

const text = localFont({
  src: [
    { path: "../fonts/NeueMontreal-Regular.otf", weight: "400", style: "normal" },
    { path: "../fonts/NeueMontreal-Medium.otf", weight: "500", style: "normal" },
    { path: "../fonts/NeueMontreal-Medium.otf", weight: "600", style: "normal" },
  ],
  variable: "--font-text",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: BRAND.name, template: `%s · ${BRAND.name}` },
  description: BRAND.tagline,
  robots: { index: false, follow: false },
  icons: { icon: BRAND.markSrc },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The app opens in light mode by default, so the browser bar matches it.
  themeColor: "#fdf8f5",
};

// Applies the saved theme before paint (no flash). Runs under the CSP nonce. Light unless the user
// picked Dark or System (keep the default in step with DEFAULT_THEME in lib/client/theme.ts).
const themeScript = `(function(){try{var t=JSON.parse(localStorage.getItem('atil.ui.theme')||'"light"');var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" className={`${display.variable} ${text.variable} h-full`} suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="h-full overflow-hidden">
        {children}
        <Toaster
          position="top-center"
          toastOptions={{
            className: "!rounded-full !border-line !bg-surface !text-ink !shadow-lift !font-sans",
          }}
        />
      </body>
    </html>
  );
}
