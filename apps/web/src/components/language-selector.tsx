'use client';
import { Languages } from 'lucide-react';
import { useI18n } from '../i18n';
import { isLocale, localeNames, locales } from '../i18n/types';

export function LanguageSelector() {
  const {t, locale, setLocale} = useI18n();
  return <label className="language-selector" title={t('界面语言')}><Languages size={15} aria-hidden="true"/><select aria-label={t('界面语言')} data-testid="language-select" value={locale} onChange={event => {if (isLocale(event.target.value)) setLocale(event.target.value);}}>{locales.map(value => <option key={value} value={value} lang={value}>{localeNames[value]}</option>)}</select></label>;
}
