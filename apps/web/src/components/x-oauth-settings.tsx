'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Info, Link as LinkIcon, Save, Trash2 } from 'lucide-react';
import { api, errorMessage, post } from '../lib/api';
import { appPath } from '../lib/paths';
import type { Settings } from '../lib/types';
import { ErrorNotice, Loading } from './ui';

interface XOAuthStatus {
  available: boolean;
  clientConfigured: boolean;
  authorized: boolean;
  redirectUri: string | null;
  scopes: string[];
  expiresAt: string | null;
  reauthorizationRequired: boolean;
  errorCode?: string;
}
type Notice = { error: boolean; message: string };
const resultMessages: Record<string, Notice> = {
  connected: { error: false, message: 'X 账号授权成功。' },
  denied: { error: true, message: '你取消了 X 授权，可以重新连接。' },
  expired: { error: true, message: '授权请求已失效，请重新连接 X 账号。' },
  session: { error: true, message: '管理员登录已失效，请登录后重新连接 X 账号。' },
  configuration: { error: true, message: '授权配置不完整，请检查 Client ID、Client Secret 和回调地址。' },
  failed: { error: true, message: 'X 授权未完成，请核对应用配置后重试。' },
};

export function XOAuthSettings({ mode }: { mode: Settings['mode'] }) {
  const client = useQueryClient();
  const status = useQuery({ queryKey: ['x-oauth'], queryFn: () => api<XOAuthStatus>('/settings/oauth/x') });
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [pending, setPending] = useState<'save' | 'connect' | 'clear' | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState('');

  useEffect(() => {
    setWebsiteUrl(new URL(appPath('/'), window.location.origin).href);
    const url = new URL(window.location.href);
    const result = url.searchParams.get('x_oauth');
    if (result) {
      setNotice(resultMessages[result] ?? resultMessages.failed);
      url.searchParams.delete('x_oauth');
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

  async function updated(value: XOAuthStatus) {
    client.setQueryData(['x-oauth'], value);
    await client.invalidateQueries({ queryKey: ['settings'] });
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setPending('save'); setNotice(null);
    try {
      const value = await api<XOAuthStatus>('/settings/oauth/x', { method: 'PUT', body: JSON.stringify({ clientId, clientSecret }) });
      setClientId(''); setClientSecret(''); await updated(value);
      setNotice({ error: false, message: '应用凭据已加密保存，请连接 X 账号完成授权。' });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function connect() {
    setPending('connect'); setNotice(null);
    try {
      const { authorizationUrl } = await post<{ authorizationUrl: string }>('/settings/oauth/x/start', {});
      const url = new URL(authorizationUrl);
      if (url.origin !== 'https://x.com' || url.pathname !== '/i/oauth2/authorize' || url.username || url.password || url.hash) throw new Error('授权地址无效，请检查服务端配置。');
      window.location.assign(url.href);
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); setPending(null); }
  }
  async function clear() {
    setPending('clear'); setNotice(null);
    try {
      const value = await api<XOAuthStatus>('/settings/oauth/x', { method: 'DELETE', body: JSON.stringify({ confirm: true }) });
      setClientId(''); setClientSecret(''); setConfirmClear(false); await updated(value);
      setNotice({ error: false, message: '已清除本网站保存的 X 应用凭据和授权。' });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice({ error: false, message: '地址已复制。' }); }
    catch { setNotice({ error: true, message: '复制未完成，请选中地址手动复制。' }); }
  }
  const data = status.data;
  const callback = data?.redirectUri ?? '';

  return <section aria-labelledby="x-oauth-title" style={{ padding: '22px 0', borderBottom: '1px solid var(--border, #e7e9ed)' }}>
    <div className="credential-row" style={{ padding: '0 0 18px', borderBottom: 0 }}><span className="provider-mark provider-x">𝕏</span><div><strong id="x-oauth-title">X 账号授权</strong><p>OAuth 2.0</p><span className={`configuration-status ${data?.authorized ? 'configured' : ''}`}>{data?.reauthorizationRequired ? '授权已失效，需要重新连接' : data?.authorized ? '已授权 · 自动续期' : data?.clientConfigured ? '应用凭据已保存 · 等待账号授权' : '尚未配置'}</span></div></div>
    {status.isPending ? <Loading label="正在读取 X 授权状态…"/> : status.error ? <ErrorNotice message={errorMessage(status.error)} retry={() => void status.refetch()}/> : data && <>
      <p style={{ fontSize: 14, lineHeight: 1.7, margin: '0 0 14px' }}>在 <a href="https://console.x.com/" target="_blank" rel="noreferrer">X 开发者控制台</a>选择 <strong>Web app, automated app or bot</strong>，填写以下地址，再将 Client ID 和 Client Secret 保存到这里。</p>
      {[{ label: 'Callback URI / redirect URL', value: callback }, { label: 'Website URL', value: websiteUrl }].map(item => <div key={item.label} style={{ marginBottom: 12 }}><label className="form-field"><span>{item.label}</span><input value={item.value} readOnly onClick={event => event.currentTarget.select()} placeholder="服务端尚未配置回调地址"/></label><button type="button" className="button button-secondary button-small" style={{ marginTop: 6 }} disabled={!item.value} onClick={() => void copy(item.value)}><Copy size={14}/>复制{item.label.startsWith('Callback') ? '回调地址' : '网站地址'}</button></div>)}
      {!data.available && <div className="notice notice-info" style={{ margin: '14px 0' }}><Info size={17}/><span>X 授权暂不可用，请在部署环境配置主密钥和 OAuth 2.0 回调地址。</span></div>}
      {data.reauthorizationRequired && <div className="notice notice-error" style={{ margin: '14px 0' }}><Info size={17}/><span>X 授权已失效，请点击连接按钮重新授权。</span></div>}
      <form onSubmit={save} style={{ display: 'grid', gap: 12, marginTop: 18 }}><fieldset disabled={!data.available || pending !== null} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 12 }}><legend style={{ fontSize: 14, fontWeight: 600, marginBottom: 10 }}>{data.clientConfigured ? '替换应用凭据（需要重新授权）' : '保存应用凭据'}</legend>
        <label className="form-field"><span>Client ID</span><input type="password" aria-label="X OAuth 2.0 Client ID" value={clientId} onChange={event => setClientId(event.target.value)} autoComplete="new-password" spellCheck={false} minLength={8} maxLength={512} required/></label>
        <label className="form-field"><span>Client Secret</span><input type="password" aria-label="X OAuth 2.0 Client Secret" value={clientSecret} onChange={event => setClientSecret(event.target.value)} autoComplete="new-password" spellCheck={false} minLength={8} maxLength={4096} required/></label>
        <button className="button button-primary" type="submit"><Save size={16}/>{pending === 'save' ? '正在保存…' : '加密保存应用凭据'}</button>
      </fieldset></form>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}><button className="button button-primary" type="button" disabled={!data.available || !data.clientConfigured || pending !== null} onClick={() => void connect()}><LinkIcon size={16}/>{pending === 'connect' ? '正在跳转…' : data.authorized ? '重新连接 X 账号' : '连接 X 账号'}</button><button className="button button-secondary button-small" type="button" disabled={!data.clientConfigured || pending !== null} onClick={() => setConfirmClear(true)}><Trash2 size={14}/>清除应用与授权</button></div>
      <p style={{ fontSize: 14, lineHeight: 1.7, color: '#656b77', marginBottom: 0 }}>{mode === 'mock' ? '当前为演示模式。可以完成真实账号授权，发布操作仍使用演示数据。' : '授权后使用该 X 账号发布。令牌过期时自动续期，授权失效后需要重新连接。'}</p>
      {confirmClear && <div className="notice notice-info" style={{ marginTop: 14, display: 'block' }}><p>确认清除本网站保存的应用凭据和账号授权？再次使用时需要重新保存并授权。</p><div style={{ display: 'flex', gap: 10, marginTop: 12 }}><button className="button button-primary button-small" type="button" disabled={pending !== null} onClick={() => void clear()}>确认清除授权</button><button className="button button-secondary button-small" type="button" disabled={pending !== null} onClick={() => setConfirmClear(false)}>取消</button></div></div>}
    </>}
    {notice && <div className={`notice ${notice.error ? 'notice-error' : 'notice-info'}`} style={{ marginTop: 14 }} role="status"><Info size={17}/><span>{notice.message}</span></div>}
  </section>;
}
