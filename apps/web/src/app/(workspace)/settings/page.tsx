'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck, Database, Globe2, Save, CheckCircle2, Server, Link as LinkIcon, SlidersHorizontal, Info, Trash2 } from 'lucide-react';
import { api, post, errorMessage } from '../../../lib/api';
import type { CredentialOverview, CredentialProvider, CredentialStatus, Preferences, Settings } from '../../../lib/types';
import { usd } from '../../../lib/format';
import { PageHeading, ErrorNotice, Loading } from '../../../components/ui';
import { XOAuthSettings } from '../../../components/x-oauth-settings';
import styles from '../../../components/settings.module.css';

type Notice = { error: boolean; message: string };
const providers: { provider: CredentialProvider; name: string; description: string; fields: { key: string; label: string }[] }[] = [
  { provider: 'twitterapi_io', name: 'TwitterAPI.io', description: '热门内容与关键词读取', fields: [{ key: 'apiKey', label: 'API Key' }] },
  { provider: 'x_official', name: 'X 官方 API', description: 'OAuth 1.0a 内容发布', fields: [{ key: 'appKey', label: 'API Key' }, { key: 'appSecret', label: 'API Secret' }, { key: 'accessToken', label: 'Access Token' }, { key: 'accessSecret', label: 'Access Token Secret' }] },
];
const sourceLabel = { none: '尚未配置', environment: '来自部署环境', encrypted: '已加密保存', disabled: '已停用' };

function CredentialForm({ item, status, masterKeyConfigured, mode, testCostMicros, onChanged }: {
  item: (typeof providers)[number]; status: CredentialStatus; masterKeyConfigured: boolean;
  mode: Settings['mode']; testCostMicros?: number; onChanged: () => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<'save' | 'clear' | 'test' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const prefix = `credential-${item.provider}`;

  async function saveCredentials(event: FormEvent) {
    event.preventDefault();
    setPending('save'); setNotice(null);
    try {
      await api(`/settings/credentials/${item.provider}`, { method: 'PUT', body: JSON.stringify({ credentials: values }) });
      setValues({}); await onChanged(); setNotice({ error: false, message: '新凭据已加密保存，后续请求立即使用新配置。' });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function clearCredentials() {
    setPending('clear'); setNotice(null);
    try {
      await api(`/settings/credentials/${item.provider}`, { method: 'DELETE', body: JSON.stringify({ confirm: true }) });
      setValues({}); setConfirmClear(false); await onChanged(); setNotice({ error: false, message: '该服务已停用；部署环境中的旧凭据也不会回退启用。' });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function testConnection() {
    setPending('test'); setNotice(null);
    try {
      const result = await post<{ connected: boolean; verified: boolean; message: string; estimatedCostUsd: number }>('/settings/test-connection', { provider: item.provider });
      setNotice({ error: mode === 'live' && !result.connected, message: result.message + (result.estimatedCostUsd > 0 ? ` 本次费用估算 ${usd(result.estimatedCostUsd)}。` : '') });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }

  return <section className={styles.credentialForm} aria-labelledby={`${prefix}-title`}>
    <div className={styles.providerHeader}>
      <span className={`${styles.providerMark} ${item.provider === 'x_official' ? styles.providerX : ''}`}>{item.provider === 'x_official' ? '𝕏' : <Database size={17}/>}</span>
      <div className={styles.providerIdentity}><strong className={styles.providerTitle} id={`${prefix}-title`}>{item.name}</strong><p className={styles.providerDescription}>{item.description}</p></div>
      <span className={`${styles.providerStatus} ${status.configured ? styles.configured : ''}`}>{sourceLabel[status.source]}{status.configured ? ' · 连接未验证' : ''}</span>
    </div>
    <div className={styles.credentialSummary}>
      {item.fields.map(field => <div key={field.key}><span>{field.label}</span><code>{status.fields[field.key]?.configured ? `••••${status.fields[field.key]?.suffix ?? ''}` : '未配置'}</code></div>)}
    </div>
    {status.errorCode && <ErrorNotice message={status.errorCode === 'MASTER_KEY_REQUIRED' ? '无法读取已保存凭据，请在服务端配置原 MASTER_KEY。' : '凭据解密失败，请核对主密钥或重新保存完整凭据。'}/>}
    <form onSubmit={saveCredentials} className={styles.form}>
      <fieldset disabled={!masterKeyConfigured || pending !== null} className={styles.fieldset}>
        <legend className={styles.formLegend}>替换为完整新凭据</legend>
        <div className={`${styles.fieldGrid} ${item.fields.length === 1 ? styles.singleField : ''}`}>
        {item.fields.map(field => <label key={field.key} className="form-field"><span>{field.label}</span><input type="password" name={`${prefix}-${field.key}`} aria-label={`${item.name} 新 ${field.label}`} autoComplete="new-password" spellCheck={false} value={values[field.key] ?? ''} onChange={event => setValues(previous => ({ ...previous, [field.key]: event.target.value }))} placeholder="输入完整新密钥" minLength={8} maxLength={4096} required/></label>)}
        </div>
        <div className={styles.actions}><button className="button button-primary" type="submit"><Save size={14}/>{pending === 'save' ? '正在加密保存…' : '加密保存新凭据'}</button></div>
      </fieldset>
    </form>
    <div className={styles.actions}>
      <button className="button button-secondary button-small" type="button" disabled={pending !== null || (mode === 'live' && (!status.configured || testCostMicros === undefined))} onClick={() => void testConnection()}><LinkIcon size={14}/>{pending === 'test' ? '正在验证…' : mode === 'mock' ? '检查演示状态' : '验证连接'}</button>
      <button className="button button-secondary button-small" type="button" disabled={pending !== null || (!status.stored && status.source !== 'environment')} onClick={() => setConfirmClear(true)}><Trash2 size={14}/>清除并停用</button>
    </div>
    {mode === 'live' && <p className={styles.hint}>{testCostMicros === undefined ? '连接测试费率尚未配置，请在部署环境补充后验证。' : `每次验证按配置估算 ${usd(testCostMicros / 1e6)}，通过预算控制后调用真实服务。`}</p>}
    {confirmClear && <div className={`notice notice-info ${styles.notice} ${styles.confirmation}`}><p>确认清除并停用 {item.name}？该操作也会停用部署环境中的回退凭据，重新启用需保存完整新凭据。</p><div className={styles.actions}><button className="button button-primary button-small" disabled={pending !== null} onClick={() => void clearCredentials()}>确认清除</button><button className="button button-secondary button-small" onClick={() => setConfirmClear(false)}>取消</button></div></div>}
    {notice && <div className={`notice ${notice.error ? 'notice-error' : 'notice-info'} ${styles.notice}`} role="status"><Info size={14}/><span>{notice.message}</span></div>}
  </section>;
}

export default function SettingsPage() {
  const client = useQueryClient();
  const [ttl, setTtl] = useState('900'), [woeid, setWoeid] = useState('1');
  const [notice, setNotice] = useState<Notice | null>(null);
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
  const credentials = useQuery({ queryKey: ['credentials'], queryFn: () => api<CredentialOverview>('/settings/credentials') });
  const prefs = useQuery({ queryKey: ['preferences'], queryFn: () => api<Preferences>('/preferences') });
  useEffect(() => { if (prefs.data) { setTtl(String(prefs.data.cacheTtlSeconds)); setWoeid(String(prefs.data.defaultWoeid)); } }, [prefs.data]);
  const save = useMutation({ mutationFn: () => api<Preferences>('/preferences', { method: 'PATCH', body: JSON.stringify({ cacheTtlSeconds: Number(ttl), defaultWoeid: Number(woeid) }) }), onSuccess: data => { client.setQueryData(['preferences'], data); void client.invalidateQueries({ queryKey: ['settings'] }); void client.invalidateQueries({ queryKey: ['trends'] }); setNotice({ error: false, message: '缓存与默认地区已更新。' }); }, onError: error => setNotice({ error: true, message: errorMessage(error) }) });
  async function credentialsChanged() { await Promise.all([client.invalidateQueries({ queryKey: ['credentials'] }), client.invalidateQueries({ queryKey: ['settings'] })]); }
  function submit(event: FormEvent) { event.preventDefault(); if (!/^\d+$/.test(woeid) || Number(woeid) < 1 || Number(woeid) > 2147483647) { setNotice({ error: true, message: '请输入有效的地区 WOEID。' }); return; } save.mutate(); }

  return <>
    <PageHeading title="系统设置"/>
    {settings.isPending ? <Loading/> : settings.error ? <ErrorNotice message={errorMessage(settings.error)} retry={() => void settings.refetch()}/> : settings.data && <>
      <div className={styles.statusBar}><CheckCircle2 size={16}/><div className={styles.statusCopy}><strong>{settings.data.mode === 'mock' ? '演示工作台已就绪' : '工作台使用真实服务配置'}</strong><span>{settings.data.mode === 'mock' ? '使用合成样例查询与演示发布，上游调用费用为零。' : '保存凭据后即时生效，连接结果需单独验证。'}</span></div><span className="subtle-badge">{settings.data.mode === 'mock' ? 'MOCK' : 'LIVE'}</span></div>
      {credentials.data && <div className={styles.securityNote}><ShieldCheck size={14}/><span>{credentials.data.masterKeyConfigured ? '主密钥已配置，新凭据使用 AES-256-GCM 加密保存。' : '保存凭据需要先在服务端配置 MASTER_KEY（64 位十六进制）。主密钥不通过页面设置。'}</span></div>}
      <div className={styles.layout}>
        <div className={styles.primaryColumn}>
          <section className={`panel ${styles.card}`}>
            <XOAuthSettings mode={settings.data.mode}/>
            {credentials.data && <details className={styles.legacy}><summary>旧版 OAuth 1.0a 配置（仅适用于已启用的旧应用）</summary><CredentialForm item={providers[1]!} status={credentials.data.providers.x_official} masterKeyConfigured={credentials.data.masterKeyConfigured} mode={settings.data.mode} testCostMicros={settings.data.pricing.xConnectionCostMicros} onChanged={credentialsChanged}/></details>}
          </section>
        </div>
        <div className={styles.secondaryColumn}>
          <section className={`panel ${styles.card}`}>
            {credentials.isPending ? <Loading label="正在读取凭据状态…"/> : credentials.error ? <ErrorNotice message={errorMessage(credentials.error)} retry={() => void credentials.refetch()}/> : credentials.data && <CredentialForm item={providers[0]!} status={credentials.data.providers.twitterapi_io} masterKeyConfigured={credentials.data.masterKeyConfigured} mode={settings.data.mode} testCostMicros={settings.data.pricing.readConnectionCostMicros} onChanged={credentialsChanged}/>}
          </section>
          <section className={`panel ${styles.card}`}><h2 className={styles.cardHeading}><SlidersHorizontal size={15}/>查询默认设置</h2><form className={styles.preferences} onSubmit={submit}>
          <label className="form-field"><span>榜单缓存时间</span><select value={ttl} onChange={event => setTtl(event.target.value)}>{[5, 15, 30, 60].map(minutes => <option key={minutes} value={minutes * 60}>{minutes} 分钟</option>)}</select><small>相同查询优先复用缓存，减少重复消耗。</small></label>
          <label className="form-field"><span>趋势默认地区</span><select value={['1', '23424977', '23424856', '23424868'].includes(woeid) ? woeid : 'custom'} onChange={event => setWoeid(event.target.value !== 'custom' ? event.target.value : '')}><option value="1">全球</option><option value="23424977">美国</option><option value="23424856">日本</option><option value="23424868">韩国</option><option value="custom">自定义 WOEID</option></select>{!['1', '23424977', '23424856', '23424868'].includes(woeid) && <input aria-label="自定义地区WOEID" inputMode="numeric" value={woeid} onChange={event => setWoeid(event.target.value)} placeholder="输入地区 WOEID"/>}<small>地区应用于趋势词；热门候选集使用全球搜索。</small></label>
          <button className="button button-primary" disabled={save.isPending || prefs.isPending}><Save size={14}/>保存偏好</button>
          </form></section>
        </div>
      </div>
      <section className={`panel ${styles.runtime}`}><h2 className={styles.cardHeading}><Server size={14}/>运行概览</h2><div className={styles.runtimeGrid}><div className={styles.runtimeItem}><span className={styles.runtimeLabel}><Database size={13}/>数据存储</span><strong>{settings.data.storageMode === 'persistent' ? 'PostgreSQL + Redis' : '本地内存'}</strong><p>{settings.data.storageMode === 'persistent' ? '草稿、凭据与记录持久保存' : '重启服务后清空服务端数据'}</p></div><div className={styles.runtimeItem}><span className={styles.runtimeLabel}><Globe2 size={13}/>发布范围</span><strong>{settings.data.mode === 'mock' ? '本地演示' : 'X 真实账号'}</strong><p>{settings.data.mode === 'mock' ? '不会向 X 发送帖子' : '按当前凭据执行发布'}</p></div><div className={styles.runtimeItem}><span className={styles.runtimeLabel}><KeyRound size={13}/>文本 / 含链接费率</span><strong>{usd(settings.data.pricing.textCostMicros / 1e6)} / {usd(settings.data.pricing.urlCostMicros / 1e6)}</strong><p>拆分主帖和回复时合计估算</p></div></div></section>
    </>}
    {(notice || prefs.error) && <div className={`notice ${notice?.error || prefs.error ? 'notice-error' : 'notice-info'}`} role="status"><Info size={17}/><span>{notice?.message || errorMessage(prefs.error)}</span></div>}
  </>;
}
