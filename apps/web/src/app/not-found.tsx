import Link from 'next/link';
export default function NotFound() {
  return <main className="standalone-message"><h1>页面不存在</h1><p>该地址没有对应的工作台页面。</p><Link href="/hot">返回热门榜单</Link></main>;
}
