'use client';
import Link from 'next/link';
import { useI18n } from '../i18n';
export default function NotFound() {
  const {t} = useI18n();
  return <main className="standalone-message"><h1>{t('页面不存在')}</h1><p>{t('该地址没有对应的工作台页面。')}</p><Link href="/hot">{t('返回热门榜单')}</Link></main>;
}
