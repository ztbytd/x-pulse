import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fingerprint, getAttempt, markAttempt, readAttempt } from './compose-attempt';

let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } });
});

describe('persistent publish request identity', () => {
  it('reuses a request ID after a lost response or page reload', () => {
    const value = fingerprint('test post', false, false, 'mock');
    const first = getAttempt(value, 'mock:admin');
    expect(readAttempt('mock:admin')).toEqual(first);
    expect(getAttempt(value, 'mock:admin').key).toBe(first.key);
    markAttempt(first, 'uncertain', 'mock:admin');
    expect(getAttempt(value, 'mock:admin')).toMatchObject({ key: first.key, status: 'uncertain' });
  });
  it('isolates mode and account spaces and creates a new ID after a deliberate edit', () => {
    const value = fingerprint('test post', false, false, 'mock');
    const first = getAttempt(value, 'mock:admin');
    expect(readAttempt('live:admin')).toBeNull();
    expect(readAttempt('mock:another-admin')).toBeNull();
    expect(getAttempt(value, 'live:admin').key).not.toBe(first.key);
    expect(getAttempt(fingerprint('edited post', false, false, 'mock'), 'mock:admin').key).not.toBe(first.key);
  });
  it('fails before publishing if the request ID cannot be persisted', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('storage denied'); } });
    expect(() => getAttempt('body', 'mock:admin')).toThrow('storage denied');
  });
  it('distinguishes attachment order, ALT versions and scheduled timestamps', () => {
    const first={id:'first',version:1,alt:'first image'},second={id:'second',version:1,alt:''};
    const original=fingerprint('post',false,false,'mock',[first,second],'2026-12-07T01:00:00.000Z');
    expect(fingerprint('post',false,false,'mock',[second,first],'2026-12-07T01:00:00.000Z')).not.toBe(original);
    expect(fingerprint('post',false,false,'mock',[{...first,version:2,alt:'edited ALT'},second],'2026-12-07T01:00:00.000Z')).not.toBe(original);
    expect(fingerprint('post',false,false,'mock',[first,second],'2026-12-07T02:00:00.000Z')).not.toBe(original);
  });
});
