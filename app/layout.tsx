import type { Metadata, Viewport } from 'next';
import { Barlow_Condensed, JetBrains_Mono, Manrope } from 'next/font/google';
import { ThemeProvider } from '@/src/components/ThemeProvider';
import './globals.css';

const barlowCondensed = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-barlow-condensed',
  display: 'swap',
});

const manrope = Manrope({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-manrope',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Sector Drop',
  description:
    'A fast-paced territory capture game with procedural coastlines, AI rivals, air wings, and ballistic artillery.',
  openGraph: {
    title: 'Sector Drop',
    description:
      'A fast-paced territory capture game with procedural coastlines, AI rivals, air wings, and ballistic artillery.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Sector Drop',
    description:
      'A fast-paced territory capture game with procedural coastlines, AI rivals, air wings, and ballistic artillery.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${barlowCondensed.variable} ${manrope.variable} ${jetbrainsMono.variable}`}
    >
      <body suppressHydrationWarning>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
