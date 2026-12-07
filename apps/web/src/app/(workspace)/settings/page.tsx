'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Database, Save, Link as LinkIcon, SlidersHorizontal, Info, Trash2 } from 'lucide-react';
import { api, post, errorMessage } from '../../../lib/api';
import type { CredentialOverview, CredentialProvider, CredentialStatus, Preferences, Settings } from '../../../lib/types';
import { useI18n } from '../../../i18n';
import { PageHeading, ErrorNotice, Loading } from '../../../components/ui';
import { XOAuthSettings } from '../../../components/x-oauth-settings';
import { ContentSettings } from '../../../components/content-settings';
import styles from '../../../components/settings.module.css';

type Notice = { error: boolean; message: string; costUsd?: number };
const providers: { provider: CredentialProvider; name: string; description: string; fields: { key: string; label: string }[] }[] = [
  { provider: 'twitterapi_io', name: 'TwitterAPI.io', description: '热门内容与关键词读取', fields: [{ key: 'apiKey', label: 'API Key' }] },
  { provider: 'x_official', name: 'X 官方 API', description: 'OAuth 1.0a 内容发布', fields: [{ key: 'appKey', label: 'API Key' }, { key: 'appSecret', label: 'API Secret' }, { key: 'accessToken', label: 'Access Token' }, { key: 'accessSecret', label: 'Access Token Secret' }] },
];
const sourceLabel = { none: '尚未配置', environment: '来自部署环境', encrypted: '已加密保存', disabled: '已停用' };

function CredentialForm({ item, status, masterKeyConfigured, mode, testCostMicros, onChanged }: {
  item: (typeof providers)[number]; status: CredentialStatus; masterKeyConfigured: boolean;
  mode: Settings['mode']; testCostMicros?: number; onChanged: () => Promise<void>;
}) {
  const { t, usd } = useI18n('settings');
  const [values, setValues] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<'save' | 'clear' | 'test' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const prefix = `credential-${item.provider}`;
  const complete = item.fields.every(field => /^[^\s*•●]{8,4096}$/.test(values[field.key] ?? ''));

  async function saveCredentials(event: FormEvent) {
    event.preventDefault();
    if (!complete) return;
    setPending('save'); setNotice(null);
    try {
      await api(`/settings/credentials/${item.provider}`, { method: 'PUT', body: JSON.stringify({ credentials: values }) });
      setValues({}); await onChanged(); setNotice({ error: false, message: t("新凭据已加密保存，后续请求立即使用新配置。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function clearCredentials() {
    setPending('clear'); setNotice(null);
    try {
      await api(`/settings/credentials/${item.provider}`, { method: 'DELETE', body: JSON.stringify({ confirm: true }) });
      setValues({}); setConfirmClear(false); await onChanged(); setNotice({ error: false, message: t("该服务已停用；部署环境中的旧凭据也不会回退启用。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function testConnection() {
    setPending('test'); setNotice(null);
    try {
      const result = await post<{ connected: boolean; verified: boolean; message: string; estimatedCostUsd: number }>('/settings/test-connection', { provider: item.provider });
      setNotice({ error: mode === 'live' && !result.connected, message: result.message, ...(result.estimatedCostUsd > 0 ? { costUsd: result.estimatedCostUsd } : {}) });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }

  return <section className={styles.credentialForm} aria-labelledby={`${prefix}-title`}>
    <div className={styles.providerHeader}>
      <span className={`${styles.providerMark} ${item.provider === 'x_official' ? styles.providerX : ''}`}>{item.provider === 'x_official' ? '𝕏' : <Database size={17}/>}</span>
      <div className={styles.providerIdentity}><strong className={styles.providerTitle} id={`${prefix}-title`}>{t(item.name)}</strong><p className={styles.providerDescription}>{t(item.description)}</p></div>
      <span className={`${styles.providerStatus} ${status.configured ? styles.configured : ''}`}>{status.configured ? t('{source} · 连接未验证', { source: t(sourceLabel[status.source]) }) : t(sourceLabel[status.source])}</span>
    </div>
    <div className={styles.credentialSummary}>
      {item.fields.map(field => <div key={field.key}><span>{field.label}</span><code>{status.fields[field.key]?.configured ? `••••${status.fields[field.key]?.suffix ?? ''}` : t("未配置")}</code></div>)}
    </div>
    {status.errorCode && <ErrorNotice message={status.errorCode === 'MASTER_KEY_REQUIRED' ? t("无法读取已保存凭据，请在服务端配置原 MASTER_KEY。") : t("凭据解密失败，请核对主密钥或重新保存完整凭据。")}/>}
    <form onSubmit={saveCredentials} className={styles.form}>
      <fieldset disabled={!masterKeyConfigured || pending !== null} className={styles.fieldset}>
        <legend className={styles.formLegend}>{status.configured ? t("服务凭据") : t("保存服务凭据")}</legend>
        <div className={`${styles.fieldGrid} ${item.fields.length === 1 ? styles.singleField : ''}`}>
        {item.fields.map(field => <label key={field.key} className="form-field"><span>{field.label}</span><input type="password" name={`${prefix}-${field.key}`} aria-label={t("{name} 新 {field}", { name: t(item.name), field: field.label })} aria-describedby={`${prefix}-hint`} autoComplete="new-password" spellCheck={false} value={values[field.key] ?? ''} onChange={event => setValues(previous => ({ ...previous, [field.key]: event.target.value }))} placeholder={status.fields[field.key]?.configured ? t('••••{suffix}（已保存）', { suffix: status.fields[field.key]?.suffix ?? '••••' }) : t("输入完整新密钥")} minLength={8} maxLength={4096} required/></label>)}
        </div>
        <div className={styles.actions}><button className="button button-primary" type="submit" disabled={!complete}><Save size={14}/>{pending === 'save' ? t("正在加密保存…") : t("加密保存新凭据")}</button></div>
      </fieldset>
    </form>
    <p className={styles.hint} id={`${prefix}-hint`}>{status.configured ? t("已保存内容以脱敏占位显示。留空保留原值，填写完整新凭据后保存替换。") : t("填写完整凭据后加密保存。")}</p>
    <div className={styles.actions}>
      <button className="button button-secondary button-small" type="button" disabled={pending !== null || mode !== 'live' || !status.configured || testCostMicros === undefined} onClick={() => void testConnection()}><LinkIcon size={14}/>{pending === 'test' ? t("正在验证…") : t("验证连接")}</button>
      <button className="button button-secondary button-small" type="button" disabled={pending !== null || (!status.stored && status.source !== 'environment')} onClick={() => setConfirmClear(true)}><Trash2 size={14}/>{t("清除并停用")}</button>
    </div>
    {mode === 'live' && <p className={styles.hint}>{testCostMicros === undefined ? t("连接测试费率尚未配置，请在部署环境补充后验证。") : t('每次验证按配置估算 {cost}，通过预算控制后调用真实服务。', { cost: usd(testCostMicros / 1e6) })}</p>}
    {confirmClear && <div className={`notice notice-info ${styles.notice} ${styles.confirmation}`}><p>{t('确认清除并停用 {name}？该操作也会停用部署环境中的回退凭据，重新启用需保存完整新凭据。', { name: t(item.name) })}</p><div className={styles.actions}><button className="button button-primary button-small" disabled={pending !== null} onClick={() => void clearCredentials()}>{t("确认清除")}</button><button className="button button-secondary button-small" onClick={() => setConfirmClear(false)}>{t("取消")}</button></div></div>}
    {notice && <div className={`notice ${notice.error ? 'notice-error' : 'notice-info'} ${styles.notice}`} role="status"><Info size={14}/><span>{notice.costUsd !== undefined ? t('{message} 本次费用估算 {cost}。', { message: t(notice.message), cost: usd(notice.costUsd) }) : t(notice.message)}</span></div>}
  </section>;
}

export default function SettingsPage() {
  const { t, number } = useI18n('settings');
  const client = useQueryClient();
  const [ttl, setTtl] = useState('900'), [woeid, setWoeid] = useState('1');
  const [notice, setNotice] = useState<Notice | null>(null);
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
  const credentials = useQuery({ queryKey: ['credentials'], queryFn: () => api<CredentialOverview>('/settings/credentials') });
  const prefs = useQuery({ queryKey: ['preferences'], queryFn: () => api<Preferences>('/preferences') });
  useEffect(() => { if (prefs.data) { setTtl(String(prefs.data.cacheTtlSeconds)); setWoeid(String(prefs.data.defaultWoeid)); } }, [prefs.data]);
  const save = useMutation({ mutationFn: () => api<Preferences>('/preferences', { method: 'PATCH', body: JSON.stringify({ cacheTtlSeconds: Number(ttl), defaultWoeid: Number(woeid) }) }), onSuccess: data => { client.setQueryData(['preferences'], data); void client.invalidateQueries({ queryKey: ['settings'] }); void client.invalidateQueries({ queryKey: ['trends'] }); setNotice({ error: false, message: t("缓存与默认地区已更新。") }); }, onError: error => setNotice({ error: true, message: errorMessage(error) }) });
  async function credentialsChanged() { await Promise.all([client.invalidateQueries({ queryKey: ['credentials'] }), client.invalidateQueries({ queryKey: ['settings'] })]); }
  function submit(event: FormEvent) { event.preventDefault(); if (!/^\d+$/.test(woeid) || Number(woeid) < 1 || Number(woeid) > 2147483647) { setNotice({ error: true, message: t("请输入有效的地区 WOEID。") }); return; } save.mutate(); }

  return <>
    <PageHeading title={t("系统设置")}/>
    {settings.isPending ? <Loading/> : settings.error ? <ErrorNotice message={errorMessage(settings.error)} retry={() => void settings.refetch()}/> : settings.data && <>
      {credentials.data && <div className={styles.securityNote}><ShieldCheck size={14}/><span>{credentials.data.masterKeyConfigured ? t("主密钥已配置，新凭据使用 AES-256-GCM 加密保存。") : t("保存凭据需要先在服务端配置 MASTER_KEY（64 位十六进制）。主密钥不通过页面设置。")}</span></div>}
      <div className={styles.layout}>
        <div className={styles.primaryColumn}>
          <section className={`panel ${styles.card}`}>
            <XOAuthSettings/>
            {credentials.data && <details className={styles.legacy}><summary>{t("旧版 OAuth 1.0a 配置（仅适用于已启用的旧应用）")}</summary><CredentialForm item={providers[1]!} status={credentials.data.providers.x_official} masterKeyConfigured={credentials.data.masterKeyConfigured} mode={settings.data.mode} testCostMicros={settings.data.pricing.xConnectionCostMicros} onChanged={credentialsChanged}/></details>}
          </section>
        </div>
        <div className={styles.secondaryColumn}>
          <section className={`panel ${styles.card}`}>
            {credentials.isPending ? <Loading label={t("正在读取凭据状态…")}/> : credentials.error ? <ErrorNotice message={errorMessage(credentials.error)} retry={() => void credentials.refetch()}/> : credentials.data && <CredentialForm item={providers[0]!} status={credentials.data.providers.twitterapi_io} masterKeyConfigured={credentials.data.masterKeyConfigured} mode={settings.data.mode} testCostMicros={settings.data.pricing.readConnectionCostMicros} onChanged={credentialsChanged}/>}
          </section>
          <section className={`panel ${styles.card}`}><h2 className={styles.cardHeading}><SlidersHorizontal size={15}/>{t("查询默认设置")}</h2><form className={styles.preferences} onSubmit={submit}>
          <label className="form-field"><span>{t("榜单缓存时间")}</span><select value={ttl} onChange={event => setTtl(event.target.value)}>{[5, 15, 30, 60].map(minutes => <option key={minutes} value={minutes * 60}>{t('{count} 分钟', { count: number(minutes) })}</option>)}</select><small>{t("相同查询优先复用缓存，减少重复消耗。")}</small></label>
          <label className="form-field"><span>{t("趋势默认地区")}</span><select value={['1', '23424977', '23424856', '23424868'].includes(woeid) ? woeid : 'custom'} onChange={event => setWoeid(event.target.value !== 'custom' ? event.target.value : '')}><option value="1">{t("全球")}</option><option value="23424977">{t("美国")}</option><option value="23424856">{t("日本")}</option><option value="23424868">{t("韩国")}</option><option value="custom">{t("自定义 WOEID")}</option></select>{!['1', '23424977', '23424856', '23424868'].includes(woeid) && <input aria-label={t("自定义地区WOEID")} inputMode="numeric" value={woeid} onChange={event => setWoeid(event.target.value)} placeholder={t("输入地区 WOEID")}/>}<small>{t("地区应用于趋势词；热门候选集使用全球搜索。")}</small></label>
          <button className="button button-primary" disabled={save.isPending || prefs.isPending}><Save size={14}/>{t("保存偏好")}</button>
          </form></section>
        </div>
      </div>
      <ContentSettings/>
    </>}
    {(notice || prefs.error) && <div className={`notice ${notice?.error || prefs.error ? 'notice-error' : 'notice-info'}`} role="status"><Info size={17}/><span>{t(notice?.message || errorMessage(prefs.error))}</span></div>}
  </>;
}
