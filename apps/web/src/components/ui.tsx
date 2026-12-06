'use client';
import type { ReactNode } from 'react';
import { AlertCircle, LoaderCircle, Inbox } from 'lucide-react';
export function Loading({ label = '正在加载…' }: {
    label?: string;
}) { return <div className="loading-state" role="status"><LoaderCircle className="spin" size={22}/><span>{label}</span></div>; }
export function ErrorNotice({ message, retry }: {
    message: string;
    retry?: () => void;
}) { return <div className="notice notice-error" role="alert"><AlertCircle size={19}/><span>{message}</span>{retry && <button className="button button-small button-secondary" onClick={retry}>重试</button>}</div>; }
export function Empty({ title, description, action }: {
    title: string;
    description: string;
    action?: ReactNode;
}) { return <div className="empty-state"><div className="empty-icon"><Inbox size={28}/></div><h3>{title}</h3><p>{description}</p>{action}</div>; }
export function PageHeading({ eyebrow, title, description, action }: {
    eyebrow: string;
    title: string;
    description: string;
    action?: ReactNode;
}) { return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action && <div className="heading-action">{action}</div>}</div>; }
export function StatCard({ label, value, detail, icon }: {
    label: string;
    value: ReactNode;
    detail: string;
    icon: ReactNode;
}) { return <div className="stat-card"><div className="stat-head"><span>{label}</span><span className="stat-icon">{icon}</span></div><div className="stat-value">{value}</div><p>{detail}</p></div>; }
