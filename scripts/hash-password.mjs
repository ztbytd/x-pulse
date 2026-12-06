import { createRequire } from 'node:module';

const requireApi = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { hash } = requireApi('bcryptjs');

async function readPassword() {
  if (!process.stdin.isTTY) {
    let content = '';
    for await (const chunk of process.stdin) content += chunk.toString();
    return content.replace(/\r?\n$/, '');
  }
  process.stderr.write('管理员密码（输入隐藏）：');
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let password = '';
    const cleanup = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', receive); process.stderr.write('\n'); };
    const receive = chunk => {
      for (const char of chunk) {
        if (char === '\u0003') { cleanup(); reject(new Error('已取消')); return; }
        if (char === '\r' || char === '\n') { cleanup(); resolve(password); return; }
        if (char === '\u007f' || char === '\b') password = Array.from(password).slice(0, -1).join('');
        else if (char >= ' ') password += char;
      }
    };
    process.stdin.on('data', receive);
  });
}

try {
  const password = await readPassword();
  if (!password || Buffer.byteLength(password, 'utf8') > 72) throw new Error('密码需要包含 1–72 个 UTF-8 字节。');
  process.stdout.write(`${await hash(password, 12)}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : '生成失败'}\n`);
  process.exitCode = 1;
}
