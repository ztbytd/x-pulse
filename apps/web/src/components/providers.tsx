'use client';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider, type Locale } from '../i18n';
export function Providers({ children, initialLocale }: {
    children: ReactNode;
    initialLocale?: Locale;
}) { const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30000 }, mutations: { retry: false } } })); return <I18nProvider initialLocale={initialLocale}><QueryClientProvider client={client}>{children}</QueryClientProvider></I18nProvider>; }
