'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Flame, Radar, PenLine, CalendarClock, Wallet, Settings, LogOut, Menu, X, Plus, RefreshCw, ChevronRight } from 'lucide-react';
import { api, post, errorMessage } from '../lib/api';
import type { Session, BillingSummary } from '../lib/types';
import { useI18n } from '../i18n';
import { LanguageSelector } from './language-selector';
import { Loading, ErrorNotice } from './ui';
import { Brand } from './brand';
const navigation = [{ href: '/hot', name: '热门榜单', icon: Flame }, { href: '/search', name: '关键词雷达', icon: Radar }, { href: '/compose', name: '发帖工作台', icon: PenLine }, { href: '/automation', name: '自动发帖', icon: CalendarClock }, { href: '/billing', name: '费用与配额', icon: Wallet }, { href: '/settings', name: '系统设置', icon: Settings }];
export function WorkspaceShell({ children }: {
    children: ReactNode;
}) {
    const {t, usd} = useI18n();
    const pathname = usePathname(), router = useRouter(), client = useQueryClient();
    const [open, setOpen] = useState(false);
    const session = useQuery({ queryKey: ['session'], queryFn: () => api<Session>('/auth/session') });
    const billing = useQuery({ queryKey: ['billing', 'current'], queryFn: () => api<BillingSummary>('/billing/summary'), enabled: session.data?.authenticated === true });
    const logout = useMutation({ mutationFn: () => post('/auth/logout', {}), onSuccess: () => { client.clear(); router.replace('/login'); } });
    useEffect(() => { if (session.data && !session.data.authenticated)
        router.replace('/login'); }, [session.data, router]);
    useEffect(() => { setOpen(false); }, [pathname]);
    if (session.isPending)
        return <Loading label={t('正在连接工作台…')}/>;
    if (session.error)
        return <main className="standalone-error"><ErrorNotice message={errorMessage(session.error)} retry={() => void session.refetch()}/></main>;
    if (!session.data?.authenticated)
        return <Loading label={t('正在打开登录页…')}/>;
    const current = navigation.find(item => pathname.startsWith(item.href));
    return <div className="app-shell">
 {open && <button className="sidebar-backdrop" aria-label={t('关闭导航')} onClick={() => setOpen(false)}/>}
 <aside className={`sidebar ${open ? 'is-open' : ''}`}>
  <Link href="/hot" className="sidebar-brand" aria-label={t('X-Pulse 首页')}><Brand variant="dark"/></Link>
  <nav className="navigation" aria-label={t('主导航')}>{navigation.map(({ href, name, icon: Icon }) => <Link key={href} className={`nav-item ${pathname.startsWith(href) ? 'active' : ''}`} href={href}><Icon size={19}/><span>{t(name)}</span>{pathname.startsWith(href) && <span className="active-indicator"/>}</Link>)}</nav>
  <div className="sidebar-bottom">
   <div className="budget-mini">
    <div className="budget-mini-title"><Wallet size={14}/><span>{t('本月预算')}</span><Link href="/billing" aria-label={t('查看本月预算')}><ChevronRight size={14}/></Link></div>
    <dl className="budget-mini-details">
     <div><dt>{t('已用')}</dt><dd title={billing.data ? usd(billing.data.estimatedCostUsd) : undefined}>{billing.data ? usd(billing.data.estimatedCostUsd) : '—'}</dd></div>
     <div><dt>{t('上限')}</dt><dd title={billing.data ? usd(billing.data.budgetMicros / 1e6) : undefined}>{billing.data ? usd(billing.data.budgetMicros / 1e6) : '—'}</dd></div>
    </dl>
    <div className="progress-track" role="progressbar" aria-label={t('本月预算已用比例')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, billing.data?.usedPercent ?? 0)}><div className={`progress-fill ${billing.data?.watermark ?? ''}`} style={{ width: `${Math.min(100, billing.data?.usedPercent ?? 0)}%` }}/></div>
    <div className="budget-mini-footer"><span>{t('剩余')}</span><strong>{billing.data ? usd(billing.data.remainingMicros / 1e6) : t('正在读取')}</strong></div>
   </div>
   <div className="user-block"><span className="user-avatar">{(session.data.user?.username ?? 'A')[0]?.toUpperCase()}</span><div><strong>{session.data.user?.username ?? t('管理员')}</strong><span>{t('管理员')}</span></div><button className="icon-button" aria-label={t('退出登录')} title={t('退出登录')} onClick={() => logout.mutate()} disabled={logout.isPending}><LogOut size={18}/></button></div>
  </div>
 </aside>
 <div className="workspace-main"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" aria-label={t(open ? '关闭导航' : '打开导航')} onClick={() => setOpen(!open)}>{open ? <X size={20}/> : <Menu size={20}/>}</button><strong>{t(current?.name ?? '概览')}</strong></div><div className="topbar-actions"><LanguageSelector/><button className="icon-button" aria-label={t('刷新页面数据')} title={t('刷新当前数据')} onClick={() => void client.invalidateQueries({ predicate: q => q.queryKey[0] !== 'session' })}><RefreshCw size={18}/></button><Link href="/compose" className="button button-primary button-small"><Plus size={16}/>{t('新建发帖')}</Link></div></header><main className="page-content">{logout.error && <ErrorNotice message={errorMessage(logout.error)}/>} {children}</main></div>
 </div>;
}
