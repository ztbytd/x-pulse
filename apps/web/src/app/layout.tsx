import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Providers } from '../components/providers';
import { localeCookie, resolveLocale } from '../i18n/types';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'X-Pulse', template: '%s · X-Pulse' },
  description: 'X-Pulse · X post discovery and publishing',
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = resolveLocale((await cookies()).get(localeCookie)?.value);
  return <html lang={locale}><body><Providers initialLocale={locale}>{children}</Providers></body></html>;
}
