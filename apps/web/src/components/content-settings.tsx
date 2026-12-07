'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, ExternalLink, Info, List, Save, Search, Sparkles, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';
import { api, post, errorMessage } from '../lib/api';
import { safeHttpUrl } from '../lib/format';
import type { AiModelSave, AiModelSettings, ResearchSave, ResearchSettings, ResearchSource, SearchProvider } from '../lib/automation-types';
import { ErrorNotice, Loading } from './ui';
import styles from './content-settings.module.css';

interface AiResponse { settings: AiModelSettings; masterKeyConfigured: boolean }
interface SearchResponse { settings: ResearchSettings; masterKeyConfigured: boolean }
type Notice = { error: boolean; message: string };
const providerNames: Record<SearchProvider, string> = { deepseek: 'DeepSeek Search', tavily: 'Tavily', exa: 'Exa', brave: 'Brave Search' };
const validKey = (value: string) => !value || /^[^\s*•●]{8,4096}$/.test(value);
const dollars = (micros: number) => String(micros / 1e6);

export function ContentSettings() {
  return <div className={styles.layout}><AiSettingsCard/><ResearchSettingsCard/></div>;
}

function AiSettingsCard() {
  const { t } = useI18n('settings');
  const keyPlaceholder = (configured: boolean, suffix: string | null) => configured ? t('••••{suffix}（已保存）', { suffix: suffix ?? '••••' }) : t('输入 API Key');
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['content-settings', 'ai'], queryFn: () => api<AiResponse>('/settings/ai') });
  const [form, setForm] = useState<AiModelSave | null>(null);
  const [key, setKey] = useState('');
  const [cost, setCost] = useState('0.02');
  const [models, setModels] = useState<string[]>([]);
  const [pending, setPending] = useState<'save' | 'clear' | 'models' | 'test' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [result, setResult] = useState('');
  function apply(data: AiResponse) {
    const { configured, apiKeySuffix, ...values } = data.settings;
    setForm(values); setCost(dollars(values.estimatedCostMicros)); setKey('');
  }
  useEffect(() => { if (query.data && !form) apply(query.data); }, [query.data, form]);
  function update<K extends keyof AiModelSave>(field: K, value: AiModelSave[K]) { setForm(previous => previous ? { ...previous, [field]: value } : previous); }
  async function changed(data: AiResponse) { client.setQueryData(['content-settings', 'ai'], data); apply(data); await client.invalidateQueries({ queryKey: ['automation', 'readiness'] }); }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || !validKey(key) || !Number.isFinite(Number(cost)) || Number(cost) <= 0) return;
    setPending('save'); setNotice(null);
    try {
      const data = await api<AiResponse>('/settings/ai', { method: 'PUT', body: JSON.stringify({ ...form, model: form.model.trim(), baseUrl: form.baseUrl.trim(), estimatedCostMicros: Math.round(Number(cost) * 1e6), ...(key ? { apiKey: key } : {}) }) });
      await changed(data); setNotice({ error: false, message: t("AI 模型配置已保存。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function getModels() {
    setPending('models'); setNotice(null);
    try {
      const data = await api<{ models: string[] }>('/settings/ai/models');
      setModels(data.models);
      setNotice({ error: false, message: data.models.length ? t("已读取模型列表，可选择或手动填写。") : t("接口没有返回模型列表，请手动填写模型名称。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function test() {
    setPending('test'); setNotice(null); setResult('');
    try { const data = await post<{ text: string }>('/settings/ai/test', {}); setResult(data.text); await client.invalidateQueries({ queryKey: ['billing'] }); setNotice({ error: false, message: t("测试生成完成，未发布。") }); }
    catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function clear() {
    if (!window.confirm(t("清除 AI 模型凭据？后续任务需要重新配置模型才能执行。"))) return;
    setPending('clear'); setNotice(null);
    try { const data = await api<AiResponse>('/settings/ai', { method: 'DELETE', body: JSON.stringify({ confirm: true }) }); await changed(data); setModels([]); setResult(''); setNotice({ error: false, message: t("AI 模型凭据已清除。") }); }
    catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  const saved = query.data?.settings;
  return <section className={'panel ' + styles.card} aria-labelledby="ai-model-title">
    <div className={styles.heading}><h2 id="ai-model-title"><Bot size={16}/>{t("AI 模型")}</h2><span className={styles.status + (saved?.configured ? ' ' + styles.configured : '')}>{saved?.configured ? t("已配置") : t("尚未完成配置")}</span></div>
    {query.isPending ? <Loading label={t("正在读取 AI 模型配置…")}/> : query.error ? <ErrorNotice message={errorMessage(query.error)} retry={() => void query.refetch()}/> : form && <>
      <form onSubmit={save} className={styles.form}>
        <fieldset className={styles.fieldset} disabled={pending !== null || !query.data?.masterKeyConfigured}>
          <label className={styles.field}><span>{t("接口类型")}</span><input value={t("OpenAI 兼容接口")} readOnly/></label>
          <label className={styles.field}><span>AI Base URL</span><input type="url" value={form.baseUrl} onChange={event => update('baseUrl', event.target.value)} placeholder="https://api.example.com/v1" required/></label>
          <label className={styles.field}><span>AI API Key</span><input type="password" aria-label="AI API Key" value={key} onChange={event => setKey(event.target.value)} placeholder={keyPlaceholder(Boolean(saved?.apiKeySuffix), saved?.apiKeySuffix ?? null)} autoComplete="new-password" spellCheck={false} maxLength={4096}/><small>{t("留空保留已保存的 Key。可先保存接口与 Key，再获取模型列表。")}</small></label>
          <label className={styles.field}><span>{t("模型名称")}</span><input value={form.model} onChange={event => update('model', event.target.value)} list="content-model-list" placeholder={t("选择或手动填写模型名称")} maxLength={256}/><datalist id="content-model-list">{models.map(model => <option key={model} value={model}/>)}</datalist></label>
          <label className={styles.field}><span>{t("默认写作提示词")}</span><textarea value={form.systemPrompt} onChange={event => update('systemPrompt', event.target.value)} rows={5} maxLength={16000} required/><small>{t("计划中的内容提示词会与这套写作要求一起使用。")}</small></label>
          <details className={styles.advanced}>
            <summary>{t("高级设置")}</summary>
            <div className={styles.grid}>
              <label className={styles.field}><span>{t("温度")}</span><input type="number" min={0} max={2} step={0.1} value={form.temperature} onChange={event => update('temperature', Number(event.target.value))} required/></label>
              <label className={styles.field}><span>{t("最大输出 Token")}</span><input type="number" min={128} max={8192} value={form.maxOutputTokens} onChange={event => update('maxOutputTokens', Number(event.target.value))} required/></label>
              <label className={styles.field + ' ' + styles.full}><span>{t("单次生成费用估算（USD）")}</span><input type="number" aria-label={t("AI 单次调用费用估算")} min={0.000001} max={1000} step={0.000001} value={cost} onChange={event => setCost(event.target.value)} required/><small>{t("用于现有总预算的调用前预留，不是新的费用上限。")}</small></label>
            </div>
          </details>
          <div className={styles.actions}><button className="button button-primary" type="submit" disabled={!validKey(key) || !form.baseUrl.trim() || (!saved?.apiKeySuffix && !key) || Number(cost) <= 0}><Save size={14}/>{pending === 'save' ? t("正在保存…") : t("保存模型配置")}</button></div>
        </fieldset>
      </form>
      {!query.data?.masterKeyConfigured && <p className={styles.hint}>{t("保存凭据需要先配置服务端主密钥。")}</p>}
      <div className={styles.actions + ' ' + styles.actionsAfter}>
        <button className="button button-secondary button-small" type="button" disabled={pending !== null || !saved?.apiKeySuffix} onClick={() => void getModels()}><List size={14}/>{pending === 'models' ? t("正在获取…") : t("获取模型列表")}</button>
        <button className="button button-secondary button-small" type="button" disabled={pending !== null || !saved?.configured} onClick={() => void test()}><Sparkles size={14}/>{pending === 'test' ? t("正在生成…") : t("测试生成")}</button>
        <button className="button button-secondary button-small" type="button" disabled={pending !== null || !saved?.apiKeySuffix} onClick={() => void clear()}><Trash2 size={14}/>{t("清除模型凭据")}</button>
      </div>
      <p className={styles.hint + ' ' + styles.hintAfter}>{t("测试使用已保存的配置，实际调用计入现有总预算。")}</p>
      {result && <div className={styles.result}><p>{result}</p></div>}
    </>}
    {notice && <div className={'notice ' + (notice.error ? 'notice-error' : 'notice-info') + ' ' + styles.notice} role="status"><Info size={14}/><span>{t(notice.message)}</span></div>}
  </section>;
}

function ResearchSettingsCard() {
  const { t, number } = useI18n('settings');
  const keyPlaceholder = (configured: boolean, suffix: string | null) => configured ? t('••••{suffix}（已保存）', { suffix: suffix ?? '••••' }) : t('输入 API Key');
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['content-settings', 'search'], queryFn: () => api<SearchResponse>('/settings/search') });
  const [form, setForm] = useState<ResearchSave | null>(null);
  const [key, setKey] = useState('');
  const [cost, setCost] = useState('0.001');
  const [testQuery, setTestQuery] = useState('');
  const [sources, setSources] = useState<ResearchSource[]>([]);
  const [pending, setPending] = useState<'save' | 'clear' | 'test' | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  function apply(data: SearchResponse, provider = data.settings.provider, maxResults = data.settings.maxResults) {
    const saved = data.settings.providers[provider];
    setForm({ provider, maxResults, baseUrl: saved.baseUrl, estimatedCostMicros: saved.estimatedCostMicros });
    setCost(dollars(saved.estimatedCostMicros)); setKey(''); setSources([]);
  }
  useEffect(() => { if (query.data && !form) apply(query.data); }, [query.data, form]);
  function update<K extends keyof ResearchSave>(field: K, value: ResearchSave[K]) { setForm(previous => previous ? { ...previous, [field]: value } : previous); }
  async function changed(data: SearchResponse, provider = data.settings.provider) { client.setQueryData(['content-settings', 'search'], data); apply(data, provider); await client.invalidateQueries({ queryKey: ['automation', 'readiness'] }); }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || !validKey(key) || !Number.isFinite(Number(cost)) || Number(cost) <= 0) return;
    setPending('save'); setNotice(null);
    try {
      const data = await api<SearchResponse>('/settings/search', { method: 'PUT', body: JSON.stringify({ ...form, baseUrl: form.baseUrl.trim(), estimatedCostMicros: Math.round(Number(cost) * 1e6), ...(key ? { apiKey: key } : {}) }) });
      await changed(data); setNotice({ error: false, message: t("检索服务已保存并设为当前服务。") });
    } catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function test(event: FormEvent) {
    event.preventDefault();
    if (!testQuery.trim()) return;
    setPending('test'); setNotice(null); setSources([]);
    try { const data = await post<{ sources: ResearchSource[] }>('/settings/search/test', { query: testQuery.trim() }); setSources(data.sources); await client.invalidateQueries({ queryKey: ['billing'] }); setNotice({ error: false, message: t('检索完成，找到 {count} 条资料。', { count: number(data.sources.length) }) }); }
    catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  async function clear() {
    if (!form || !window.confirm(t('清除 {name} 的检索凭据？', { name: providerNames[form.provider] }))) return;
    setPending('clear'); setNotice(null);
    try { const data = await api<SearchResponse>('/settings/search/' + form.provider, { method: 'DELETE', body: JSON.stringify({ confirm: true }) }); await changed(data, form.provider); setNotice({ error: false, message: t("所选检索服务的凭据已清除。") }); }
    catch (error) { setNotice({ error: true, message: errorMessage(error) }); }
    finally { setPending(null); }
  }
  const saved = form ? query.data?.settings.providers[form.provider] : undefined;
  const current = form?.provider === query.data?.settings.provider;
  return <section className={'panel ' + styles.card} aria-labelledby="research-service-title">
    <div className={styles.heading}><h2 id="research-service-title"><Search size={16}/>{t("网络检索")}</h2><span className={styles.status + (saved?.configured && current ? ' ' + styles.configured : '')}>{saved?.configured ? current ? t("当前服务已配置") : t("已保存，待切换") : t("尚未完成配置")}</span></div>
    {query.isPending ? <Loading label={t("正在读取检索配置…")}/> : query.error ? <ErrorNotice message={errorMessage(query.error)} retry={() => void query.refetch()}/> : form && <>
      <form onSubmit={save} className={styles.form}>
        <fieldset className={styles.fieldset} disabled={pending !== null || !query.data?.masterKeyConfigured}>
          <label className={styles.field}><span>{t("检索服务")}</span><select value={form.provider} onChange={event => { if (query.data) { apply(query.data, event.target.value as SearchProvider, form.maxResults); setNotice(null); } }}>{Object.entries(providerNames).map(([provider, name]) => <option key={provider} value={provider}>{name}</option>)}</select><small>{t("每个服务独立保存凭据，点击保存后切换当前检索服务。")}</small></label>
          <label className={styles.field}><span>{t("检索 Base URL")}</span><input type="url" value={form.baseUrl} onChange={event => update('baseUrl', event.target.value)} required/></label>
          <label className={styles.field}><span>{t("检索 API Key")}</span><input type="password" aria-label={t("检索 API Key")} value={key} onChange={event => setKey(event.target.value)} placeholder={keyPlaceholder(Boolean(saved?.apiKeySuffix), saved?.apiKeySuffix ?? null)} autoComplete="new-password" spellCheck={false} maxLength={4096}/><small>{t("留空保留该服务已保存的 Key。")}</small></label>
          <label className={styles.field}><span>{t("每次检索结果数")}</span><input type="number" min={1} max={10} value={form.maxResults} onChange={event => update('maxResults', Number(event.target.value))} required/></label>
          <details className={styles.advanced}>
            <summary>{t("调用费用估算")}</summary>
            <label className={styles.field}><span>{t("单次检索费用估算（USD）")}</span><input type="number" aria-label={t("检索单次调用费用估算")} min={0.000001} max={1000} step={0.000001} value={cost} onChange={event => setCost(event.target.value)} required/><small>{t("用于现有总预算的调用前预留，不增加独立限额。")}</small></label>
          </details>
          <div className={styles.actions}><button className="button button-primary" type="submit" disabled={!validKey(key) || !form.baseUrl.trim() || (!saved?.apiKeySuffix && !key) || Number(cost) <= 0}><Save size={14}/>{pending === 'save' ? t("正在保存…") : t("保存检索配置")}</button><button className="button button-secondary" type="button" disabled={!saved?.apiKeySuffix} onClick={() => void clear()}><Trash2 size={14}/>{t("清除检索凭据")}</button></div>
        </fieldset>
      </form>
      <form className={styles.testQuery + ' ' + styles.testQueryAfter} onSubmit={test}>
        <label className={styles.field}><span>{t("测试关键词")}</span><input value={testQuery} onChange={event => setTestQuery(event.target.value)} maxLength={128} placeholder={t("输入要检索的内容")} required/></label>
        <button className="button button-secondary" type="submit" disabled={pending !== null || !saved?.configured || !current || !testQuery.trim()}><Search size={14}/>{pending === 'test' ? t("正在检索…") : t("测试检索")}</button>
      </form>
      <p className={styles.hint + ' ' + styles.hintAfter}>{current ? t("测试使用已保存的服务，实际调用计入现有总预算。") : t("先保存所选服务，再测试检索。")}</p>
      {sources.length > 0 && <div className={styles.result}>{sources.map(source => <div className={styles.source} key={source.id}>{safeHttpUrl(source.url) ? <a href={safeHttpUrl(source.url)!} target="_blank" rel="noopener noreferrer"><ExternalLink size={12}/>{source.title || source.url}</a> : <span>{source.title}</span>}<p>{source.content.slice(0, 240)}</p></div>)}</div>}
    </>}
    {notice && <div className={'notice ' + (notice.error ? 'notice-error' : 'notice-info') + ' ' + styles.notice} role="status"><Info size={14}/><span>{t(notice.message)}</span></div>}
  </section>;
}
