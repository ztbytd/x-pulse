'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { api, post, errorMessage } from '../../lib/api';
import type { Session } from '../../lib/types';
import { Brand } from '../../components/brand';

export default function LoginPage() {
  const router = useRouter(), client = useQueryClient();
  const [username, setUsername] = useState('admin'), [password, setPassword] = useState(''), [show, setShow] = useState(false);
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<Session>('/auth/session') });
  const login = useMutation({
    mutationFn: (input: { username: string; password: string }) => post<Session>('/auth/login', input),
    onSuccess: data => { client.clear(); client.setQueryData(['session'], data); router.replace('/hot'); },
  });
  useEffect(() => { if (session.data?.authenticated) router.replace('/hot'); }, [session.data, router]);
  function submit(event: FormEvent) { event.preventDefault(); login.mutate({ username, password }); }

  return <main className="login-page login-page-clean">
    <section className="login-form-side">
      <div className="login-card">
        <Brand variant="light" className="login-brand"/>
        <h1>管理员登录</h1>
        <form onSubmit={submit}>
          <label className="form-field"><span>管理员账号</span><input id="admin-username" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" required maxLength={100}/></label>
          <label className="form-field"><span>密码</span><span className="password-field"><input id="admin-password" aria-label="密码" value={password} onChange={event => setPassword(event.target.value)} type={show ? 'text' : 'password'} autoComplete="current-password" required maxLength={256}/><button type="button" className="icon-button" aria-label={show ? '隐藏密码' : '显示密码'} onClick={() => setShow(!show)}>{show ? <EyeOff size={18}/> : <Eye size={18}/>}</button></span></label>
          {login.error && <div className="login-error" role="alert">{errorMessage(login.error)}</div>}
          <button className="button button-primary login-submit" disabled={login.isPending || !username || !password}>{login.isPending ? <><LoaderCircle size={17} className="spin"/>正在登录…</> : '登录工作台'}</button>
        </form>
        {session.error && <div className="login-error" role="alert">{errorMessage(session.error)} <button className="text-button" onClick={() => void session.refetch()}>重新连接</button></div>}
      </div>
    </section>
  </main>;
}
