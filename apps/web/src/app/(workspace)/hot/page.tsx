'use client';
import { Flame } from 'lucide-react';
import { PageHeading } from '../../../components/ui';
import { FeedWorkspace } from '../../../components/feed-workspace';
export default function HotPage() { return <><PageHeading title="热门榜单" action={<span className="page-indicator"><Flame size={16}/>全球热门候选集</span>}/><FeedWorkspace /></>; }
