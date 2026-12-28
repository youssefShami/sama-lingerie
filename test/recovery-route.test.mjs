import test from 'node:test';
import assert from 'node:assert/strict';
import { mock } from 'node:test';

const origin = 'https://store.example.invalid';
const provider = 'https://project.example.invalid';
let providerCalls = 0;
let rows = new Map();
mock.module('../netlify/lib/db.mjs', {
  exports: {
    backend:'supabase', SUPABASE_URL:provider,
    async getSetting(key) { return structuredClone(rows.get(key) || null); },
    async transact(key, operation) {
      const outcome=operation(structuredClone(rows.get(key) || null));
      if (outcome.value !== undefined) rows.set(key,outcome.value);
      return outcome.result;
    },
    sb() { return { auth: {
      async getUser() { providerCalls++; return {error:new Error('invalid proof')}; },
      async getClaims() { return {error:new Error('invalid proof')}; }
    }}; }
  }
});
const { default: handler } = await import('../netlify/functions/recovery.mjs');

function config() {
  const now=Math.floor(Date.now()/1000);
  Object.assign(process.env,{
    SAMA_PRODUCTION_ORIGIN:origin,
    SAMA_RECOVERY_SETUP_ENABLED:'true',
    SAMA_RECOVERY_ENABLED:'true',
    SAMA_RECOVERY_UID:'00000000-0000-4000-8000-000000000001',
    SAMA_RECOVERY_GRANT_ID:'00000000-0000-4000-8000-000000000002',
    SAMA_RECOVERY_EMAIL:'owner@example.invalid',
    SAMA_RECOVERY_UNTIL:String(now+900),
    SUPABASE_ANON_KEY:'sb_publishable_test_fixture'
  });
  rows=new Map();providerCalls=0;
}
function call(method='GET',host=origin,headerOrigin=origin,data={}) {
  return handler(new Request(host+'/api/recovery-config',{
    method,headers:{'content-type':'application/json',...(headerOrigin?{origin:headerOrigin}:{})},
    ...(method==='GET'?{}:{body:JSON.stringify(data)})
  }),{ip:'test'});
}
test('setup is unavailable by default and does not disclose configuration',async()=>{
  config();delete process.env.SAMA_RECOVERY_SETUP_ENABLED;
  const response=await call();
  assert.equal(response.status,404);
  assert.equal((await response.json()).publicKey,undefined);
});
test('the setup response contains only browser-facing configuration',async()=>{
  config();
  const response=await call();
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{enabled:true,recoveryEnabled:true,url:provider,publicKey:'sb_publishable_test_fixture'});
});
test('a mistakenly configured secret key is not returned',async()=>{
  config();process.env.SUPABASE_ANON_KEY='sb_secret_fixture';
  assert.equal((await call()).status,404);
});
test('another origin or absent POST Origin is denied before provider access',async()=>{
  config();
  assert.equal((await call('GET','https://other.example.invalid','https://other.example.invalid')).status,403);
  assert.equal((await call('POST',origin,'')).status,403);
  assert.equal(providerCalls,0);
});
test('a valid setup page does not imply permission to reset',async()=>{
  config();delete process.env.SAMA_RECOVERY_ENABLED;
  assert.equal((await call('POST')).status,404);
  assert.equal(providerCalls,0);
});
test('invalid provider proof never changes staff credentials',async()=>{
  config();
  const response=await call('POST',origin,origin,{
    proof:'not-a-real-token-but-long-enough-to-check',
    admin1:'fixture-primary-password-1',
    superadmin:'fixture-superadmin-password-2'
  });
  assert.equal(response.status,403);
  assert.equal(providerCalls,1);
  assert.equal(rows.has('accounts-v1'),false);
});

test('email request uses only configured mailbox and exact approved callback, with no signup', async t => {
  config();
  const callback = origin + '/sama-studio-' + 'a'.repeat(24) + '/recovery';
  process.env.SAMA_RECOVERY_CALLBACK = callback;
  const send = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new URL(url).searchParams.get('redirect_to'), callback);
    const payload = JSON.parse(init.body);
    assert.equal(payload.email, 'owner@example.invalid');
    assert.equal(payload.create_user, false);
    return Response.json({});
  });
  const request = (extra={}) => call('POST', origin, origin, {action:'email', ...extra});
  assert.equal((await request({email:'other@example.invalid'})).status,403);
  assert.equal((await request({redirect:'https://other.invalid'})).status,403);
  assert.equal(send.mock.callCount(),0);
  const answer = await request();
  assert.equal(answer.status,202);
  assert.deepEqual(await answer.json(),{ok:true});
  assert.equal(send.mock.callCount(),1);
  process.env.SAMA_RECOVERY_CALLBACK = 'https://other.invalid/recovery';
  assert.equal((await request()).status,404);
  assert.equal(send.mock.callCount(),1);
});
