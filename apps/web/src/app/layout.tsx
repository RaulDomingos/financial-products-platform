import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Providers } from './providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Financial Products Platform', template: '%s | Financial Products Platform' },
  description:
    'Configure, simulate and monitor structured financial products. Demo application with fictional data.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The Content-Security-Policy carries a nonce that exists only per request (src/proxy.ts), and
  // Next.js can stamp it on its scripts only while rendering one. Opting the whole tree into
  // per-request rendering is what makes that possible; the pages fetch their data on the client
  // anyway, so little is lost.
  await connection();

  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
