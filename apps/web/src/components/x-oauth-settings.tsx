'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Info, Link as LinkIcon, Save, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';
import { api, errorMessage, post } from '../lib/api';
import { appPath } from '../lib/paths';
import { ErrorNotice, Loading } from './ui';
import styles from './settings.module.css';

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

export function XOAuthSettings() {
  const { t } = useI18n('settings');
  const client = useQueryClient();
  const status = useQuery({ queryKey: ['x-oauth'], queryFn: () => api<XOAuthStatus>('/settings/oauth/x') });
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [pending, setPending] = useState<'save' | 'connect' | 'clear' | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState('');
  const complete = /^[^\s*•●]{8,512}$/.test(clientId) && /^[^\s*•●]{8,4096}$/.test(clientSecret);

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
    event.preventDefault();
    if (!complete) return;
    setPending('save'); setNotice(null);
    try {
      const value = await api<XOAuthStatus>('/settings/oauth/x', { method: 'PUT', body: JSON.stringify({ clientId, clientSecret }) });
      setClientId(''); setClientSecret(''); await updated(value);
      setNotice({ error: false, message: t("应用凭据已加密保存，请连接 X 账号完成授权。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function connect() {
    setPending('connect'); setNotice(null);
    try {
      const { authorizationUrl } = await post<{ authorizationUrl: string }>('/settings/oauth/x/start', {});
      const url = new URL(authorizationUrl);
      if (url.origin !== 'https://x.com' || url.pathname !== '/i/oauth2/authorize' || url.username || url.password || url.hash) throw new Error(t("授权地址无效，请检查服务端配置。"));
      window.location.assign(url.href);
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); setPending(null); }
  }
  async function clear() {
    setPending('clear'); setNotice(null);
    try {
      const value = await api<XOAuthStatus>('/settings/oauth/x', { method: 'DELETE', body: JSON.stringify({ confirm: true }) });
      setClientId(''); setClientSecret(''); setConfirmClear(false); await updated(value);
      setNotice({ error: false, message: t("已清除本网站保存的 X 应用凭据和授权。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); setNotice({ error: false, message: t("地址已复制。") }); }
    catch { setNotice({ error: true, message: t("复制未完成，请选中地址手动复制。") }); }
  }
  const data = status.data;
  const callback = data?.redirectUri ?? '';

  return <section aria-labelledby="x-oauth-title" className={styles.oauthSection}>
    <div className={styles.providerHeader}><span className={`${styles.providerMark} ${styles.providerX}`}>𝕏</span><div className={styles.providerIdentity}><strong id="x-oauth-title" className={styles.providerTitle}>{t("X 账号授权")}</strong><p className={styles.providerDescription}>OAuth 2.0</p></div><span className={`${styles.providerStatus} ${data?.authorized ? styles.configured : ''}`}>{data?.reauthorizationRequired ? t("授权已失效，需要重新连接") : data?.authorized ? t("已授权 · 自动续期") : data?.clientConfigured ? t("应用凭据已保存 · 等待账号授权") : t("尚未配置")}</span></div>
    {status.isPending ? <Loading label={t("正在读取 X 授权状态…")}/> : status.error ? <ErrorNotice message={errorMessage(status.error)} retry={() => void status.refetch()}/> : data && <>
      <p className={styles.introduction}><a href="https://console.x.com/" target="_blank" rel="noreferrer">{t('X 开发者控制台')}</a> — {t('选择 Web app, automated app or bot，填写地址并保存 Client ID、Client Secret。')}</p>
      <div className={styles.addressList}>{[{ label: 'Callback URI / redirect URL', value: callback }, { label: 'Website URL', value: websiteUrl }].map(item => <div className={styles.addressRow} key={item.label}><label className={styles.addressLabel} htmlFor={item.label.startsWith('Callback') ? 'x-oauth-callback' : 'x-oauth-website'}>{item.label}</label><div className={styles.addressControl}><input id={item.label.startsWith('Callback') ? 'x-oauth-callback' : 'x-oauth-website'} value={item.value} readOnly onClick={event => event.currentTarget.select()} placeholder={t("服务端尚未配置回调地址")}/><button type="button" className="button button-secondary button-small" aria-label={item.label.startsWith('Callback') ? t("复制回调地址") : t("复制网站地址")} disabled={!item.value} onClick={() => void copy(item.value)}><Copy size={13}/>{t("复制")}</button></div></div>)}</div>
      {!data.available && <div className={`notice notice-info ${styles.notice}`}><Info size={14}/><span>{t("X 授权暂不可用，请在部署环境配置主密钥和 OAuth 2.0 回调地址。")}</span></div>}
      {data.reauthorizationRequired && <div className={`notice notice-error ${styles.notice}`}><Info size={14}/><span>{t("X 授权已失效，请点击连接按钮重新授权。")}</span></div>}
      <form onSubmit={save} className={styles.form}><fieldset disabled={!data.available || pending !== null} className={styles.fieldset}><legend className={styles.formLegend}>{t("应用凭据")}</legend>
        <div className={styles.fieldGrid}>
        <label className="form-field"><span>Client ID</span><input type="password" aria-label="X OAuth 2.0 Client ID" aria-describedby="x-oauth-credentials-hint" value={clientId} onChange={event => setClientId(event.target.value)} placeholder={data.clientConfigured ? t("••••••••（已保存）") : t("输入 Client ID")} autoComplete="new-password" spellCheck={false} minLength={8} maxLength={512} required/></label>
        <label className="form-field"><span>Client Secret</span><input type="password" aria-label="X OAuth 2.0 Client Secret" aria-describedby="x-oauth-credentials-hint" value={clientSecret} onChange={event => setClientSecret(event.target.value)} placeholder={data.clientConfigured ? t("••••••••（已保存）") : t("输入 Client Secret")} autoComplete="new-password" spellCheck={false} minLength={8} maxLength={4096} required/></label>
        </div>
        <div className={styles.actions}><button className="button button-secondary" type="submit" disabled={!complete}><Save size={14}/>{pending === 'save' ? t("正在保存…") : t("加密保存应用凭据")}</button></div>
      </fieldset></form>
      <p className={styles.hint} id="x-oauth-credentials-hint">{data.clientConfigured ? t("已保存内容以脱敏占位显示。留空保留原值，替换时需填写完整 Client ID 和 Client Secret，并重新授权。") : t("Client ID 和 Client Secret 加密保存后，连接 X 账号完成授权。")}</p>
      <div className={styles.actions}><button className="button button-primary" type="button" disabled={!data.available || !data.clientConfigured || pending !== null} onClick={() => void connect()}><LinkIcon size={14}/>{pending === 'connect' ? t("正在跳转…") : data.authorized ? t("重新连接 X 账号") : t("连接 X 账号")}</button><button className="button button-secondary button-small" type="button" disabled={!data.clientConfigured || pending !== null} onClick={() => setConfirmClear(true)}><Trash2 size={14}/>{t("清除应用与授权")}</button></div>
      <p className={styles.hint}>{t("授权后使用该 X 账号发布。令牌过期时自动续期，授权失效后需要重新连接。")}</p>
      {confirmClear && <div className={`notice notice-info ${styles.notice} ${styles.confirmation}`}><p>{t("确认清除本网站保存的应用凭据和账号授权？再次使用时需要重新保存并授权。")}</p><div className={styles.actions}><button className="button button-primary button-small" type="button" disabled={pending !== null} onClick={() => void clear()}>{t("确认清除授权")}</button><button className="button button-secondary button-small" type="button" disabled={pending !== null} onClick={() => setConfirmClear(false)}>{t("取消")}</button></div></div>}
    </>}
    {notice && <div className={`notice ${notice.error ? 'notice-error' : 'notice-info'} ${styles.notice}`} role="status"><Info size={14}/><span>{t(notice.message)}</span></div>}
  </section>;
}
