'use client';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
export function Providers({ children }: {
    children: ReactNode;
}) { const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30000 }, mutations: { retry: false } } })); return <QueryClientProvider client={client}>{children}</QueryClientProvider>; }
