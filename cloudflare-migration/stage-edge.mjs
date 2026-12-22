import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const stage = resolve(process.argv[2] || '.netlify/supabase-stage');
const edge = join(stage, 'supabase/functions/sama');
const runtime = join(edge, '_runtime');
await mkdir(runtime, { recursive: true });
await cp('netlify', join(runtime, 'netlify'), { recursive: true });
await cp('sales.js', join(runtime, 'sales.cjs'));
await writeFile(join(runtime, 'sales.js'), "export { default } from './sales.cjs';\n");
for (const file of ['deno.json', 'netlify-shim.mjs']) await cp(join('supabase/functions/sama', file), join(edge, file));
const source = await readFile('supabase/functions/sama/index.ts', 'utf8');
await writeFile(join(edge, 'index.ts'), source.replaceAll('../../../netlify/', './_runtime/netlify/'));
await cp('supabase/config.toml', join(stage, 'supabase/config.toml'));
console.log('Staged the Supabase Edge function');
