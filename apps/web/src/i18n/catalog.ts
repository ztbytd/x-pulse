import { commonMessages } from './messages/common';
import { settingsMessages } from './messages/settings';
import { automationMessages } from './messages/automation';
import { contentMessages } from './messages/content';
import { errorMessages } from './messages/errors';
import type { Locale, MessageParams, MessageScope, TranslationEntries } from './types';

export const catalogs: Record<MessageScope, TranslationEntries> = { common: commonMessages, settings: settingsMessages, automation: automationMessages, content: contentMessages };
type Entry = { source: string; translations: TranslationEntries[string] };
type Pattern = { expression: RegExp; names: string[]; entry: Entry; specificity: number };
type Index = { exact: Map<string, Entry>; patterns: Pattern[] };
const indexes = new Map<MessageScope, Index>();
const placeholder = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;
export function interpolate(message: string, params: MessageParams = {}): string {
  return message.replace(placeholder, (token, name: string) => params[name] === undefined ? token : String(params[name]));
}
function indexFor(scope: MessageScope): Index {
  const cached = indexes.get(scope);
  if (cached) return cached;
  const exact = new Map<string, Entry>(), patterns: Pattern[] = [];
  const entries = { ...errorMessages, ...commonMessages, ...catalogs[scope] };
  for (const [source, translations] of Object.entries(entries)) {
    const entry = {source, translations};
    // Static and interpolated notices are recognized in every supported language.
    for (const text of [source, ...Object.values(translations)]) {
      exact.set(text, entry);
      const names: string[] = [];
      let cursor = 0, pattern = '^';
      for (const match of text.matchAll(placeholder)) {
        pattern += text.slice(cursor, match.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(.*?)';
        names.push(match[1]); cursor = match.index! + match[0].length;
      }
      if (!names.length) continue;
      pattern += text.slice(cursor).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
      patterns.push({ expression: new RegExp(pattern, 'su'), names, entry, specificity: text.replace(placeholder, '').length });
    }
  }
  // Prefer full confirmation/notice sentences over shorter button templates.
  patterns.sort((a, b) => b.specificity - a.specificity);
  for (const [source, translations] of Object.entries(entries)) exact.set(source, {source, translations});
  const result = {exact, patterns}; indexes.set(scope, result); return result;
}
export function translate(message: string, locale: Locale, params: MessageParams = {}, scope: MessageScope = 'common'): string {
  const index = indexFor(scope);
  let entry = index.exact.get(message), captured: MessageParams = {};
  if (!entry) {
    for (const pattern of index.patterns) {
      const match = pattern.expression.exec(message);
      if (match) {
        entry = pattern.entry;
        captured = Object.fromEntries(pattern.names.map((name, i) => [name, match[i + 1]]));
        break;
      }
    }
  }
  const text = entry ? locale === 'zh-CN' ? entry.source : entry.translations[locale] : message;
  return interpolate(text, {...captured, ...params});
}
