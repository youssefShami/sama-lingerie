// Stages the public site and places the dashboard at a stable private path.
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const out = 'dist-site';
const localAdminPath = '.sama-admin-path';
let adminPath = process.env.SAMA_ADMIN_PATH?.trim();
if (!adminPath && process.env.CF_PAGES) throw new Error('Set the SAMA_ADMIN_PATH secret on the Cloudflare Pages project, or the dashboard address would change.');
if (!adminPath) {
  try {
    adminPath = readFileSync(localAdminPath, 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    adminPath = `sama-studio-${randomBytes(12).toString('hex')}`;
    writeFileSync(localAdminPath, adminPath + '\n', { mode: 0o600, flag: 'wx' });
  }
}
if (!/^sama-studio-[a-f0-9]{24}$/.test(adminPath)) throw new Error('SAMA_ADMIN_PATH must be sama-studio- followed by 24 lowercase hexadecimal characters.');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const files = [
  'index.html', 'about.html', '404.html', 'styles.css', 'shop.css', 'copy.js', 'sales.js',
  'main.js', 'shop.js', 'products.js', 'receipt-print.js', 'robots.txt', 'sitemap.xml', 'site.webmanifest', 'favicon.ico'
];
for (const file of files) cpSync(file, `${out}/${file}`);
cpSync('img', `${out}/img`, { recursive: true, filter: (path) => !/preview-/.test(path) });
cpSync('vendor', `${out}/vendor`, { recursive: true });
cpSync('admin', `${out}/${adminPath}`, { recursive: true });
const vendor = `${out}/${adminPath}/vendor`;
mkdirSync(vendor);
for (const [source, target] of [
  ['@zxing/browser/umd/zxing-browser.min.js', 'scanner.js'],
  ['@zxing/browser/LICENSE', 'scanner-LICENSE.txt'],
  ['@zxing/library/LICENSE', 'zxing-LICENSE.txt'],
  ['qrcode-generator/qrcode.js', 'qr.js'],
  ['@supabase/supabase-js/dist/umd/supabase.js', 'supabase.js']
]) cpSync(`node_modules/${source}`, `${vendor}/${target}`);
const dashboardPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const dashboardHeaders = `  X-Robots-Tag: noindex, nofollow\n  Cache-Control: no-cache\n  Content-Security-Policy: ${dashboardPolicy}\n  Permissions-Policy: camera=(self), microphone=(), geolocation=()\n`;
const recoveryOrigin = process.env.SAMA_RECOVERY_AUTH_ORIGIN?.trim();
let recoveryHeaders = '';
if (recoveryOrigin) {
  const parsed = new URL(recoveryOrigin);
  if (parsed.protocol !== 'https:' || parsed.origin !== recoveryOrigin) throw new Error('Use an exact HTTPS recovery auth origin');
  const policy = dashboardPolicy.replace("connect-src 'self'", "connect-src 'self' " + recoveryOrigin);
  recoveryHeaders = ['recovery', 'recovery.html'].map(page => `/${adminPath}/${page}\n  ! X-Robots-Tag\n  X-Robots-Tag: noindex, nofollow\n  ! Cache-Control\n  Cache-Control: no-store\n  ! Content-Security-Policy\n  Content-Security-Policy: ${policy}\n  ! Permissions-Policy\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Referrer-Policy: no-referrer\n`).join('');
}
const manifestHeaders = `/${adminPath}/dashboard.webmanifest\n  Content-Type: application/manifest+json; charset=utf-8\n`;
// Name shop files after their content so browsers can keep them until they change.
mkdirSync(`${out}/assets`);
const hashed = new Map(['styles.css', 'shop.css', 'copy.js', 'sales.js', 'main.js', 'shop.js', 'products.js'].map(file => {
  const content = readFileSync(`${out}/${file}`);
  const name = file.replace(/(\.\w+)$/, `.${createHash('sha256').update(content).digest('hex').slice(0, 10)}$1`);
  writeFileSync(`${out}/assets/${name}`, content);
  return [file, `/assets/${name}`];
}));
for (const page of ['index.html', 'about.html', '404.html']) {
  writeFileSync(`${out}/${page}`, readFileSync(`${out}/${page}`, 'utf8').replace(/(\s(?:src|href)=")\/?([\w.-]+)"/g,
    (match, start, file) => hashed.has(file) ? `${start}${hashed.get(file)}"` : match));
}
const cacheHeaders = '/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n' +
  '/vendor/*\n  Cache-Control: public, max-age=31536000, immutable\n/img/*\n  Cache-Control: public, max-age=604800\n';
const shopHeaders = ['/', '/index.html', '/about', '/about.html', '/404.html'].map(path =>
  `${path}\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n`).join('');
writeFileSync(`${out}/_headers`, `${cacheHeaders}${shopHeaders}/${adminPath}\n${dashboardHeaders}/${adminPath}/*\n${dashboardHeaders}${manifestHeaders}${recoveryHeaders}`);
if (process.env.CF_PAGES || process.env.SAMA_BUILD_TARGET === 'cloudflare') {
  const publicOrigin = process.env.SAMA_PUBLIC_ORIGIN || 'https://sama-lingerie.pages.dev';
  if (publicOrigin) {
    const url = new URL(publicOrigin);
    if (url.protocol !== 'https:' || url.origin !== publicOrigin) throw new Error('Use an HTTPS origin without a trailing slash');
    for (const file of ['index.html', 'about.html', 'sitemap.xml', 'robots.txt']) {
      const output = `${out}/${file}`;
      writeFileSync(output, readFileSync(output, 'utf8').replaceAll('https://sama-lingerie.netlify.app', publicOrigin));
    }
  }
  writeFileSync(`${out}/_routes.json`, JSON.stringify({
    version: 1, include: ['/api/*', '/r/*'], exclude: []
  }));
}
console.log('Staged public storefront and dashboard in dist-site');
