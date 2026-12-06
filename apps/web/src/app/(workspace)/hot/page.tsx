'use client';
import { Flame } from 'lucide-react';
import { PageHeading } from '../../../components/ui';
import { FeedWorkspace } from '../../../components/feed-workspace';
export default function HotPage() { return <><PageHeading eyebrow="DISCOVER" title="热门榜单" description="发现值得关注的讨论，把热点转化为下一次创作的灵感。" action={<span className="page-indicator"><Flame size={16}/>全球热门候选集</span>}/><FeedWorkspace /></>; }
