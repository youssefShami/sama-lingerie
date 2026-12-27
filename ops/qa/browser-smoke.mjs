// End-to-end UI regression suite: loopback static server and synthetic APIs only.
// This suite must never connect to a production store.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { chromium, webkit } from 'playwright';

const root = path.resolve('dist-site');
const types = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.json':'application/json', '.woff2':'font/woff2' };
const fixture = {
  about:{acceptOrders:true},
  cats:[{ id:'pajamas', en:'Pajamas', ar:'بيجاما' }, { id:'robes', en:'Robes', ar:'أرواب' }],
  colors:{ blue:{en:'Blue',ar:'أزرق',hex:'#BBD5EA'} }, deals:[],
  products:[
    {id:'fixture-pj',cat:'pajamas',en:'QA Satin pajamas',ar:'بيجاما ساتان',price:20,old:30,img:'/favicon.ico',sizes:['S','M'],colors:['blue'],den:'Soft satin'},
    {id:'fixture-robe',cat:'robes',en:'QA Cotton robe',ar:'روب قطن',price:12,img:'/favicon.ico',sizes:['M'],colors:['blue']},
    {id:'fixture-out',cat:'robes',en:'QA Sold out robe',ar:'روب غير متوفر',price:10,img:'/favicon.ico',sizes:['S'],colors:['blue']}
  ]
};
const code = 'a'.repeat(48);
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url,'http://127.0.0.1');
    let file = path.resolve(root,'.'+decodeURIComponent(url.pathname));
    if (!file.startsWith(root+path.sep) && file !== root) throw Error();
    if ((await stat(file)).isDirectory()) file = path.join(file,'index.html');
    res.writeHead(200,{'Content-Type':types[path.extname(file)] || 'application/octet-stream'});
    res.end(await readFile(file));
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const admin = process.env.SAMA_ADMIN_PATH || 'sama-studio-000000000000000000000000';
async function smoke(engine, label, viewport) {
  const browser = await engine.launch({headless:true});
  try {
    const context = await browser.newContext({viewport,reducedMotion:'reduce',isMobile:label==='iPhone',hasTouch:label!=='Desktop'});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    let checkedOrders=0, trackingRequests=0, catalogMode='unavailable', stockFailure=false;
    await context.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==origin) return route.abort();
      if(!url.pathname.startsWith('/api/')) return route.continue();
      const reply=(json,status=200)=>route.fulfill({status,json});
      if(url.pathname==='/api/catalog') return catalogMode==='unavailable' ? reply({error:'Fixture outage'},503)
        : reply({...fixture,about:{acceptOrders:catalogMode==='open'}});
      if(url.pathname==='/api/inventory') return stockFailure ? reply({error:'Fixture outage'},503) : reply({available:{'fixture-pj':2,'fixture-robe':2,'fixture-out':0},variants:{'fixture-pj':{'S|blue':0,'M|blue':2}}});
      if(url.pathname==='/api/auth') {
        if(req.method()==='POST') return reply({code:'mfa_required'},401);
        return reply({},401);
      }
      if(url.pathname==='/api/orders' && url.searchParams.has('challenge')) return reply({seed:'qa-local-fixture',sig:'qa-fixture',bits:1,exp:Date.now()+60000});
      if(url.pathname==='/api/orders' && req.method()==='POST') {
        const body=req.postDataJSON();
        if(body.action==='track') {trackingRequests++;return reply({order:{ref:'QA-001',status:'confirmed'}});}
        checkedOrders++;
        assert.equal(body.items[0].id,'fixture-pj');
        assert.equal(body.items[0].size,'M');
        return reply({ref:'QA-001',trackingCode:code,items:[],subtotalCents:2000,deliveryFeeCents:0,totalCents:2000});
      }
      return reply({error:'No fixture for route'},404);
    });
    await page.goto(origin+'/');
    await page.locator('#shopLaunchStatus [data-catalog-retry]').waitFor();
    assert.equal(await page.locator('#shopGrid .pcard').count(),0,'No packaged demo catalogue on API failure');
    assert.equal(await page.evaluate(()=>window.SamaShop.canOrder),false);
    catalogMode='paused';
    await page.locator('#shopLaunchStatus [data-catalog-retry]').click();
    await page.waitForFunction(()=>window.SamaShop?.live===true);
    await page.locator('#shopGrid .pcard[data-id=fixture-pj]').waitFor();
    assert.equal(await page.locator('#shopGrid [data-add=fixture-pj]').isDisabled(),true);
    await page.locator('#shopGrid [data-quick=fixture-pj]').click();
    assert.equal(await page.locator('#quick [data-quick-add]').isDisabled(),true);
    assert.equal(checkedOrders,0);
    catalogMode='open'; stockFailure=true;
    await page.goto(origin+'/');
    await page.locator('#shopLaunchStatus [data-catalog-retry]').waitFor();
    assert.equal(await page.locator('#shopGrid [data-add=fixture-pj]').isDisabled(),true);
    stockFailure=false;
    await page.locator('#shopLaunchStatus [data-catalog-retry]').click();
    await page.waitForFunction(()=>window.SamaShop?.canOrder===true);
    await page.locator('#shopGrid .pcard').filter({hasText:'QA Satin pajamas'}).waitFor();
    await page.locator('#shopGrid .pcard.is-out[data-id=fixture-out]').waitFor();
    const cards=page.locator('#shopGrid .pcard');
    assert.equal(await cards.count(),3);
    await page.locator('#shopSearch').fill('satin');
    assert.equal(await cards.count(),1);
    await page.locator('#shopReset').click();
    await page.locator('#shopAvailable').check();
    assert.equal(await cards.count(),2);
    await page.locator('#shopDiscount').check();
    assert.equal(await cards.count(),1);
    await page.locator('#shopReset').click();
    await page.locator('#shopSort').selectOption('low');
    assert.equal(await cards.first().getAttribute('data-id'),'fixture-out');
    await page.locator('#shopReset').click();
    await page.locator('#shopSize').selectOption('S');
    await page.locator('#shopAvailable').check();
    assert.equal(await cards.count(),0);
    await page.locator('#shopReset').click();
    // A shared product link must open the correct product and prevent sold-out variant selection.
    await page.goto(origin+'/?product=fixture-pj');
    await page.locator('#quick.is-open').waitFor();
    assert.match(await page.locator('#quick .quick__title').textContent(),/QA Satin pajamas/);
    assert.equal(await page.locator('#quick [data-size="S"]').isDisabled(),true);
    assert.equal(await page.locator('#quick [data-size="M"]').isEnabled(),true);
    await page.locator('#quick [data-quick-add]').click();
    await page.locator('#cart.is-open').waitFor();
    assert.match(await page.locator('#cartItems').textContent(),/QA Satin pajamas/);
    await page.locator('[data-checkout-open]').click();
    await page.locator('#checkout').waitFor();
    await page.locator('#checkout [name=name]').fill('Synthetic QA');
    await page.locator('#checkout [name=phone]').fill('76123456');
    await page.locator('#checkout [name=deliveryZone]').selectOption('saida');
    await page.locator('#checkout [name=address]').fill('Fixture street, QA only');
    await page.locator('#robot').click();
    await page.waitForFunction(()=>document.querySelector('#robot').getAttribute('aria-checked')==='true');
    // Checkout requires a minimum interaction interval; no timer or challenge bypass.
    await page.waitForTimeout(2600);
    await page.locator('#checkoutSubmit').click();
    await page.locator('#orderDone').waitFor();
    assert.equal(await page.locator('#doneTrackingCode').textContent(),code);
    assert.equal(checkedOrders,1);
    await page.locator('#cart [data-cart-close]').first().click();
    const track=page.locator('#trackOrderForm');
    await page.locator('#orderTracking summary').click();
    await track.locator('[name=code]').fill(code);
    await track.locator('button').click();
    await page.waitForFunction(()=>document.querySelector('#trackOrderResult').textContent.includes('Confirmed'));
    assert.equal(trackingRequests,1);
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await page.locator('#nav:not(.is-hidden)').waitFor();
    await page.locator('#langToggle').click();
    assert.equal(await page.locator('html').getAttribute('lang'),'ar');
    assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),true,'No horizontal page overflow');
    await page.goto(origin+'/'+admin+'/');
    await page.locator('#loginForm').waitFor();
    await page.locator('#loginUser').fill('synthetic-owner');
    await page.locator('#loginPw').fill('synthetic-password');
    await page.locator('#loginBtn').click();
    await page.locator('#loginFactor').waitFor();
    assert.equal(await page.locator('#loginFactor').isVisible(),true);
    assert.deepEqual(errors,[],label+' page JavaScript errors');
    console.log(label+': launch pause, catalogue and stock outage recovery, search, filters, sharing, cart, synthetic checkout, tracking, RTL and MFA login passed.');
  } finally { await browser.close(); }
}
try {
  await smoke(chromium,'Desktop',{width:1280,height:900});
  await smoke(chromium,'Android',{width:393,height:852});
  await smoke(webkit,'iPhone',{width:390,height:844});
} finally { await new Promise(resolve=>server.close(resolve)); }
