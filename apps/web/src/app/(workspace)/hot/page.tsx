'use client';
import { Flame } from 'lucide-react';
import { PageHeading } from '../../../components/ui';
import { FeedWorkspace } from '../../../components/feed-workspace';
import { useI18n } from '../../../i18n';
export default function HotPage() { const { t } = useI18n('content'); return <><PageHeading title={t('热门榜单')} action={<span className="page-indicator"><Flame size={16}/>{t('全球热门候选集')}</span>}/><FeedWorkspace /></>; }
