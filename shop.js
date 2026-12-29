/* =========================================================
   SAMA — shop, offers, quick view, cart, checkout (orders API)
   + live catalogue from /api/catalog (falls back to products.js)
   + editable About content ([data-about])
   ========================================================= */
(() => {
  'use strict';
  const html = document.documentElement;
  const DEFAULT_CONTACT = { whatsapp: '96176910051', instagram: 'sama_lingerie.lb' };
  const mobile = window.matchMedia('(max-width: 860px)');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------- data ---------------- */
  const SEED = window.SAMA_DATA || { CATS: [], PRODUCTS: [], DEALS: [], COLORS: {}, ABOUT: null };
  const ALL = { id: 'all', en: 'All', ar: 'الكل' };
  function normalize(c) {
    return {
      cats: [ALL, ...(c.cats || []).filter(k => k.id !== 'all')],
      products: (c.products || []).filter(p => !p.hidden),
      deals: c.deals || [],
      colors: c.colors || {},
      about: c.about || null
    };
  }
  let D = normalize({ cats: SEED.CATS, products: SEED.PRODUCTS, deals: SEED.DEALS, colors: SEED.COLORS, about: SEED.ABOUT });
  let live = false;
  let available = {}, variantStock = {};
  let stockRequest = 0;

  async function loadAvailability() {
    const revision = ++stockRequest;
    try {
      const { response, data } = await request('/api/inventory?availability=1', { cache: 'no-store' });
      if (!response.ok || !data?.available || revision !== stockRequest) return false;
      const variants = data.variants || {};
      const changed = JSON.stringify([available, variantStock]) !== JSON.stringify([data.available, variants]);
      available = data.available; variantStock = variants;
      return changed;
    } catch { return false; }
  }

  function refreshAvailability() {
    return loadAvailability().then((changed) => {
      if (!changed) return;
      renderGrid(false); renderOffers(); renderCart();
      if (quick?.classList.contains('is-open')) renderQuick();
    });
  }


  async function request(path, options = {}, timeout = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(path, { ...options, signal: controller.signal });
      const data = await response.json().catch(() => null);
      return { response, data };
    } finally {
      clearTimeout(timer);
    }
  }
  async function loadLive(fresh = false) {
    try {
      const { response, data } = await request(fresh ? `/api/catalog?quote=${Date.now()}` : '/api/catalog', { headers: { accept: 'application/json' } });
      if (!response.ok || !Array.isArray(data?.products) || !Array.isArray(data?.cats)) return false;
      D = normalize(data);
      copy.setOverrides(data.about?.copy);
      live = true;
      return true;
    } catch (error) { return false; }
  }

  /* ---------------- i18n ---------------- */
  const lang = () => (html.lang === 'ar' ? 'ar' : 'en');
  const copy = window.SamaCopy;
  const sales = window.SamaSales;
  const contact = () => {
    const saved = D.about?.contact;
    return {
      whatsapp: typeof saved?.whatsapp === 'string' && /^[1-9][0-9]{7,14}$/.test(saved.whatsapp) ? saved.whatsapp : DEFAULT_CONTACT.whatsapp,
      instagram: typeof saved?.instagram === 'string' && /^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$/i.test(saved.instagram) ? saved.instagram : DEFAULT_CONTACT.instagram
    };
  };
  const withStoreHandle = value => value.replaceAll('@' + DEFAULT_CONTACT.instagram, '@' + contact().instagram);
  const t = key => key === 'noOffers' ? withStoreHandle(copy.get('shop.' + key)) : copy.get('shop.' + key);
  const money = n => `$${Number(n).toFixed(n % 1 ? 2 : 0)}`;
  const byId = id => D.products.find(p => p.id === id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tx = key => esc(t(key));
  const name = p => p[lang()] || p.en || '';
  const colorName = k => (D.colors[k] ? D.colors[k][lang()] : k);
  const colorHex = k => /^#[0-9a-f]{6}$/i.test(D.colors[k]?.hex || '') ? D.colors[k].hex : '#ddd';
  const onSale = p => p.old != null && p.old !== '' && Number(p.old) > Number(p.price);
  const pct = p => Math.round((1 - p.price / p.old) * 100);
  const quantityAvailable = (id) => Number.isSafeInteger(available[id]) ? available[id] : Infinity;
  // Where the shop counts sizes and colors, each one has its own number left.
  const optionAvailable = (id, size, color) => variantStock[id]
    ? Math.min(quantityAvailable(id), variantStock[id][(size || '') + '|' + (color || '')] || 0) : quantityAvailable(id);
  const optionsOf = p => (p.sizes?.length ? p.sizes : ['']).flatMap(size => (p.colors?.length ? p.colors : ['']).map(color => ({ size, color })));
  const firstOption = (p, size) => {
    const options = optionsOf(p).filter(option => size === undefined || option.size === size);
    return options.find(option => optionAvailable(p.id, option.size, option.color) > 0) || options[0];
  };
  const isOut = p => p.stock === false || quantityAvailable(p.id) === 0 ||
    (!!variantStock[p.id] && !optionsOf(p).some(({ size, color }) => optionAvailable(p.id, size, color) > 0));
  const catName = id => { const c = D.cats.find(k => k.id === id); return c ? (id === 'all' ? t('allCats') : c[lang()]) : ''; };

  // small image for grids: uploaded photos carry a `thumb`; stock photos get a smaller width param
  function small(u) {
    if (!u) return '';
    if (/images\.(unsplash|pexels)\.com/.test(u)) return u.replace(/([?&])w=\d+/, '$1w=640');
    return u;
  }
  const thumb = p => p.thumb || small(p.img);
  // the photo of one color, when the owner added one
  const colorPhoto = (p, color) => (p.colorImgs && Object.hasOwn(p.colorImgs, color) && p.colorImgs[color]) || '';

  /* ---------------- state ---------------- */
  let filter = 'all';
  const MAX_LINE = 20;
  const MAX_LINES = 40;
  let cart = [];
  try {
    const stored = JSON.parse(localStorage.getItem('sama-cart') || '[]');
    if (Array.isArray(stored)) {
      cart = stored.filter((line) => line && typeof line.id === 'string' && Number.isSafeInteger(line.qty) && line.qty > 0)
        .slice(0, MAX_LINES)
        .map(({ id, size, color, qty }) => ({ id, size: String(size || ''), color: String(color || ''), qty: Math.min(qty, MAX_LINE) }));
    }
  } catch (error) {}
  const save = () => { try { localStorage.setItem('sama-cart', JSON.stringify(cart)); } catch (error) {} };
  const countProduct = (id) => cart.reduce((count, line) => count + (line.id === id ? line.qty : 0), 0);
  const countOption = (id, size, color) => cart.reduce((count, line) => count + (line.id === id && line.size === size && line.color === color ? line.qty : 0), 0);
  const availableToAdd = (id, size, color) => Math.max(0, Math.min(
    quantityAvailable(id) - countProduct(id), optionAvailable(id, size, color) - countOption(id, size, color)));
  const lineOk = (line) => {
    const product = byId(line.id);
    return product && !isOut(product) && countProduct(line.id) <= quantityAvailable(line.id) &&
      countOption(line.id, line.size, line.color) <= optionAvailable(line.id, line.size, line.color) &&
      (!product.sizes?.length || product.sizes.includes(line.size)) &&
      (!product.colors?.length || product.colors.includes(line.color));
  };
  const count = () => cart.reduce((a, l) => a + l.qty, 0);
  const subtotalCents = () => cart.reduce((total, line) => total + (lineOk(line) ? sales.toCents(byId(line.id).price) * line.qty : 0), 0);
  const cartQuote = (zone) => sales.quote(subtotalCents(), D.about?.deliveryFeeCents, zone);
  let quoteOverride = null, receiptOrder = null;

  /* ---------------- DOM refs (all optional: sub-pages reuse this file) ---------------- */
  const $ = s => document.querySelector(s);
  const grid = $('#shopGrid'), chips = $('#shopChips'), offersRow = $('#offersRow');
  const drawer = $('#cart'), overlay = $('#cartOverlay'), cartItems = $('#cartItems'), cartFoot = $('#cartFoot'), cartEmpty = $('#cartEmpty');
  const quick = $('#quick'), quickOverlay = $('#quickOverlay'), quickBody = $('#quickBody');
  const toast = $('#toast');

  /* ---------------- templates ---------------- */
  const daisy = (cls = '') => `<svg class="${cls}" aria-hidden="true"><use href="#daisy"/></svg>`;
  const badge = p => isOut(p) ? `<span class="pcard__badge pcard__badge--out">${tx('soldout')}</span>`
    : onSale(p) ? `<span class="pcard__badge pcard__badge--sale">-${pct(p)}%</span>`
    : p.tag && copy.has('shop.' + p.tag) ? `<span class="pcard__badge">${tx(p.tag)}</span>` : '';

  function cardHTML(p) {
    const out = isOut(p);
    return `
      <article class="pcard is-live ${out ? 'is-out' : ''}" data-id="${p.id}" data-tilt>
        <div class="pcard__img">
          <img src="${esc(thumb(p))}" alt="${esc(name(p))}" loading="lazy" decoding="async" width="480" height="600" />
          ${badge(p)}
          <button class="pcard__quick" type="button" data-quick="${p.id}" aria-label="${tx('quick')}">${tx('quick')}</button>
          <div class="pcard__swatches">${(p.colors || []).map(c => `<i style="background:${colorHex(c)}" title="${esc(colorName(c))}"></i>`).join('')}</div>
        </div>
        <div class="pcard__meta">
          <div class="pcard__text">
            <h3>${esc(name(p))}</h3>
            <span class="pcard__price">${money(p.price)}${onSale(p) ? ` <s>${money(p.old)}</s>` : ''}</span>
          </div>
          <button class="pcard__add" type="button" data-add="${p.id}" aria-label="${out ? tx('soldout') : tx('add')}" ${out ? 'disabled' : ''}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M12 5v14M5 12h14"/></svg>
          </button>
        </div>
      </article>`;
  }

  function renderChips() {
    if (!chips) return;
    const used = new Set(D.products.map(p => p.cat));
    chips.innerHTML = D.cats.filter(c => c.id === 'all' || used.has(c.id)).map(c => `<button type="button" class="chip ${c.id === filter ? 'is-on' : ''}" aria-pressed="${c.id === filter}" data-cat="${c.id}">${c.id === 'all' ? tx('allCats') : esc(c[lang()])}</button>`).join('');
  }

  function renderGrid(animate = true) {
    if (!grid) return;
    const list = D.products.filter(p => filter === 'all' || p.cat === filter);
    grid.innerHTML = list.length ? list.map(cardHTML).join('') : `<p class="shop__emptymsg">${tx('noItems')}</p>`;
    if (!reduced && window.gsap && animate) {
      gsap.from(grid.querySelectorAll('.pcard'), { y: 36, opacity: 0, duration: .9, ease: 'power3.out', stagger: .05, clearProps: 'opacity,transform' });
    }
    if (window.ScrollTrigger) ScrollTrigger.refresh();
  }

  function renderOffers() {
    if (!offersRow) return;
    const deals = D.products.filter(onSale);
    const cards = deals.map(p => `
      <article class="ocard ${isOut(p) ? 'is-out' : ''}" data-id="${p.id}">
        <div class="ocard__img"><img src="${esc(thumb(p))}" alt="${esc(name(p))}" loading="lazy" decoding="async" width="480" height="480" /><span class="ocard__pct">-${pct(p)}%</span>${isOut(p) ? `<span class="pcard__badge pcard__badge--out ocard__out">${tx('soldout')}</span>` : ''}</div>
        <div class="ocard__meta">
          <h3>${esc(name(p))}</h3>
          <p class="ocard__price"><b>${money(p.price)}</b><s>${money(p.old)}</s><em>${tx('save')} <bdi dir="ltr">${money(p.old - p.price)}</bdi></em></p>
          <button class="btn btn--dark btn--sm" type="button" data-add="${p.id}" ${isOut(p) ? 'disabled' : ''}><span>${isOut(p) ? tx('soldout') : tx('add')}</span></button>
        </div>
      </article>`);
    const statics = D.deals.map((d, i) => `
      <article class="ocard ocard--deal ocard--deal-${i % 3}">
        ${daisy('ocard__daisy')}
        <h3>${esc(d[lang()])}</h3>
        <p>${esc(d['sub_' + lang()])}</p>
        <button class="btn btn--white btn--sm" type="button" data-cat-go="${esc(d.cat || 'all')}"><span>${tx('seeShop')}</span></button>
      </article>`);
    const out = [];
    let di = 0, pi = 0;
    while (pi < cards.length || di < statics.length) {
      if (di < statics.length) out.push(statics[di++]);
      out.push(...cards.slice(pi, pi + 2)); pi += 2;
    }
    offersRow.innerHTML = out.length ? out.join('') : `<p class="shop__emptymsg">${tx('noOffers')}</p>`;
  }

  function renderStatic() {
    document.querySelectorAll('[data-s]').forEach(el => { const v = t(el.dataset.s); if (typeof v === 'string') el.textContent = v; });
  }

  /* ---------------- about (editable from the dashboard) ---------------- */
  function aboutValue(A, k) {
    const L = lang();
    if (k === 'img' || k === 'img2') return A[k] || '';
    const m = k.match(/^pillar-(\d)-(t|d)$/);
    if (m) { const pl = (A.pillars || [])[+m[1]]; return pl ? (m[2] === 't' ? pl[L] : pl['d' + L]) : null; }
    return A[k] && typeof A[k] === 'object' ? A[k][L] : null;
  }
  function renderAbout() {
    const A = D.about; if (!A) return;
    document.querySelectorAll('[data-about]').forEach(el => {
      const k = el.dataset.about;
      const v = aboutValue(A, k);
      if (v == null) return;
      if (k === 'img' || k === 'img2') {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        if (img && v && img.getAttribute('src') !== v) { img.removeAttribute('srcset'); img.src = v; }
        return;
      }
      if (k === 'story') { el.innerHTML = String(v).split(/\n\s*\n/).filter(Boolean).map(p => `<p>${esc(p.trim())}</p>`).join(''); return; }
      if (el.textContent !== v) el.textContent = v;
    });
  }

  /* ---------------- cart ---------------- */
  function add(id, size, color, qty = 1, quiet = false) {
    if (pendingOrder) return;
    const p = byId(id); if (!p) return;
    if (isOut(p)) { showToast(t('soldoutToast')); return; }
    const option = firstOption(p, size || undefined) || { size: '', color: '' };
    size = size || option.size; color = color || option.color;
    const line = cart.find(l => l.id === id && l.size === size && l.color === color);
    const units = Math.min(qty, availableToAdd(id, size, color), MAX_LINE - (line?.qty || 0));
    if (units < 1) { showToast(t('stockLimit')); return; }
    if (line) line.qty += units;
    else if (cart.length < MAX_LINES) cart.push({ id, size, color, qty: units });
    else return;
    quoteOverride = null;
    save(); renderCart(); bump();
    if (!quiet) showToast(`${t('added')} · ${name(p)}`);
  }
  function setQty(i, qty) {
    if (!cart[i] || pendingOrder) return;
    if (qty > cart[i].qty && qty - cart[i].qty > availableToAdd(cart[i].id, cart[i].size, cart[i].color)) { showToast(t('stockLimit')); return; }
    const focus = document.activeElement?.dataset.qty;
    cart[i].qty = Math.max(0, Math.min(MAX_LINE, qty));
    const removed = cart[i].qty === 0;
    if (removed) cart.splice(i, 1);
    quoteOverride = null;
    save();
    renderCart();
    if (focus) {
      const next = [...cartItems.querySelectorAll('[data-qty]')].find((button) => button.dataset.qty === focus && !button.disabled);
      (next || drawer.querySelector('button[data-cart-close]'))?.focus({ preventScroll: true });
    }
  }
  function clear() { cart = []; quoteOverride = null; save(); renderCart(); }

  function renderCart() {
    const n = count();
    document.querySelectorAll('[data-cart-count]').forEach(el => { el.textContent = n; el.classList.toggle('is-zero', n === 0); });
    document.body.classList.toggle('has-items', n > 0);
    if (!drawer) return;
    const bagVisible = co.hidden && done.hidden && waitBox.hidden;
    cartEmpty.hidden = !bagVisible || n > 0;
    cartItems.hidden = !bagVisible || n === 0;
    cartFoot.hidden = !bagVisible || n === 0;
    const lbl = $('#cartCountLabel'); if (lbl) lbl.textContent = t(n === 1 ? 'itemOne' : 'itemMany').replaceAll('{count}', String(n));
    const canCheckout = drawer.querySelector('[data-checkout-open]');
    canCheckout.disabled = !cart.length || !cart.every(lineOk);
    $('#bagNotice').hidden = !cart.length || !canCheckout.disabled;
    const scroll = cartItems.scrollTop;
    cartItems.innerHTML = cart.map((l, i) => {
      const p = byId(l.id);
      if (!p) return `<li class="cline cline--gone"><div class="cline__info"><h4>—</h4><p>${tx('soldout')}</p></div><button class="cline__x" type="button" data-qty="${i}:-999" aria-label="${tx('remove')}">×</button></li>`;
      const out = !lineOk(l);
      return `
        <li class="cline ${out ? 'cline--gone' : ''}">
          <img src="${esc(small(colorPhoto(p, l.color)) || thumb(p))}" alt="" loading="lazy" decoding="async" />
          <div class="cline__info">
            <h4>${esc(name(p))}</h4>
            <p>${esc(l.size)}${l.color ? ` · ${esc(colorName(l.color))}` : ''}${out ? ` · <b>${tx('soldout')}</b>` : ''}</p>
            <div class="cline__row">
              <div class="qty"><button type="button" data-qty="${i}:-1" aria-label="${tx('qtyDown')}">−</button><span>${l.qty}</span><button type="button" data-qty="${i}:1" aria-label="${tx('qtyUp')}" ${out || l.qty >= MAX_LINE || availableToAdd(l.id, l.size, l.color) < 1 ? 'disabled' : ''}>+</button></div>
              <b>${out ? '—' : money(p.price * l.qty)}</b>
            </div>
          </div>
          <button class="cline__x" type="button" data-qty="${i}:-999" aria-label="${tx('remove')}">×</button>
        </li>`;
    }).join('');
    cartItems.scrollTop = scroll;
    renderAmounts();
  }

  function fillAmounts(prefix, amounts) {
    $(`#${prefix}Subtotal`).textContent = sales.money(amounts.subtotalCents);
    $(`#${prefix}Fee`).textContent = amounts.deliveryFeeCents === null ? t('deliveryPending') : sales.money(amounts.deliveryFeeCents);
    $(`#${prefix}TotalLabel`).textContent = t(amounts.deliveryFeeCents === null ? 'beforeDelivery' : 'totalDue');
    $(`#${prefix}Amount`).textContent = sales.money(amounts.totalCents);
  }
  function renderAmounts() {
    const area = co.elements.deliveryZone.value;
    const bag = cartQuote(area);
    const checkout = quoteOverride || bag;
    fillAmounts('bag', bag);
    fillAmounts('checkout', checkout);
    $('#bagSaidaNote').hidden = bag.subtotalCents <= sales.SAIDA_FREE_ABOVE || area === 'saida';
    $('#checkoutTotal').textContent = sales.money(checkout.totalCents);
    if (receiptOrder) fillAmounts('invoice', receiptOrder);
  }

  function bump() {
    document.querySelectorAll('.cart-btn').forEach(b => { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); });
  }
  let toastT;
  function showToast(msg) {
    if (!toast) return;
    toast.textContent = msg; toast.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => toast.classList.remove('is-on'), 2200);
  }

  let dialog = null, opener = null, lockedScroll = null;
  function updateViewport() {
    if (!dialog || !mobile.matches) return;
    const viewport = window.visualViewport;
    html.style.setProperty('--shop-height', `${viewport?.height || window.innerHeight}px`);
    html.style.setProperty('--shop-top', `${Math.max(0, viewport?.offsetTop || 0)}px`);
  }
  function lock(on) {
    if (on) {
      if (mobile.matches && lockedScroll === null) {
        lockedScroll = window.scrollY;
        document.body.style.setProperty('--shop-scroll', `${-lockedScroll}px`);
        document.body.classList.add('is-mobile-locked');
      }
      document.body.classList.add('is-locked');
      window.__lenis?.stop();
      updateViewport();
    } else {
      document.body.classList.remove('is-locked', 'is-mobile-locked');
      document.body.style.removeProperty('--shop-scroll');
      html.style.removeProperty('--shop-height');
      html.style.removeProperty('--shop-top');
      window.__lenis?.start();
      if (lockedScroll !== null) window.scrollTo(0, lockedScroll);
      lockedScroll = null;
    }
  }
  window.visualViewport?.addEventListener('resize', updateViewport);
  window.visualViewport?.addEventListener('scroll', updateViewport);
  window.addEventListener('resize', updateViewport);

  function toggleDialog(panel, on) {
    const shade = panel === drawer ? overlay : quickOverlay;
    panel.classList.toggle('is-open', on);
    shade.classList.toggle('is-open', on);
    panel.toggleAttribute('inert', !on);
    panel.setAttribute('aria-hidden', String(!on));
  }
  function openDialog(panel) {
    if (dialog === panel) return;
    if (dialog) toggleDialog(dialog, false);
    else opener = document.activeElement;
    dialog = panel;
    toggleDialog(panel, true);
    lock(true);
    panel.focus({ preventScroll: true });
  }
  function closeDialog(panel) {
    if (!panel || dialog !== panel || submitting) return;
    toggleDialog(panel, false);
    dialog = null;
    lock(false);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    opener = null;
  }
  function openCart() {
    if (!drawer || dialog === drawer) return;
    if (pendingOrder) openCheckout();
    else if (waiting) showWait();
    else showBag();
    openDialog(drawer);
    if (!pendingOrder) refreshAvailability();
  }
  function closeCart() {
    if (submitting) return;
    if (!pendingOrder) resetRobot();
    closeDialog(drawer);
  }

  /* ---------------- checkout (orders API + not-a-robot proof of work) ---------------- */
  const co = $('#checkout'), done = $('#orderDone'), robot = $('#robot'), coErr = $('#checkoutErr'), coSubmit = $('#checkoutSubmit');
  let captcha = null, robotBusy = false, generation = 0, coStarted = 0;
  let submitting = false, pendingOrder = null;
  const waitBox = $('#orderWait');
  let waiting = null, waitTimer, waitPolls = 0, replaces = '';
  const fields = ['name', 'phone', 'address', 'notes'];
  const originalDigits = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
  const normalizedPhone = (phone) => phone.replace(/[٠-٩۰-۹]/g, (digit) => String(originalDigits.indexOf(digit) % 10));

  /* The code step replaces the details while the customer proves the phone number. */
  const codeBox = $('#phoneCode'), codeResend = $('#phoneCodeResend');
  let codeTimer;
  function closeCode() {
    if (!codeBox) return;
    clearInterval(codeTimer);
    codeBox.hidden = true;
    co.classList.remove('is-code');
    co.elements.phoneCode.value = '';
  }
  /* Google makes sure a person is asking before each SMS. Its script loads only when a code is really needed. */
  let googleScript = null, googleWidget = null, googleTimer, resending = false;
  function googleBusy(on) {
    clearTimeout(googleTimer);
    co.classList.toggle('is-asking', on);
    // A closed picture puzzle tells the page nothing, so the button comes back by itself.
    if (on) googleTimer = setTimeout(() => googleBusy(false), 8000);
    status();
  }
  async function askGoogle(siteKey) {
    googleBusy(true);
    try {
      googleScript ||= new Promise((resolve, reject) => {
        window.samaGoogleReady = resolve;
        const script = document.createElement('script');
        script.src = 'https://www.google.com/recaptcha/api.js?onload=samaGoogleReady&render=explicit&hl=' + lang();
        script.onerror = reject;
        document.head.append(script);
        setTimeout(reject, 15000);
      });
      await googleScript;
      if (googleWidget === null) {
        googleWidget = window.grecaptcha.render('phoneRobot', {
          sitekey: siteKey, size: 'invisible', badge: 'inline',
          callback: (token) => { googleBusy(false); submitCode({ phoneRobot: token, ...(resending ? { phoneResend: true } : {}) }); },
          'error-callback': () => { googleBusy(false); smsProblem('busy'); }
        });
      } else window.grecaptcha.reset(googleWidget);
      window.grecaptcha.execute(googleWidget);
    } catch (error) {
      googleScript = null;
      googleBusy(false);
      smsProblem('busy');
    }
  }
  /** No SMS is possible, so the customer can send the same bag on WhatsApp. */
  function smsProblem(reason) {
    if (reason === 'country') invalid('phone', 'errSmsCountry');
    const lines = cart.map((line) => {
      const p = byId(line.id);
      const color = line.color ? colorName(line.color) : '';
      return p ? `• ${name(p)}${line.size || color ? ` — ${[line.size, color].filter(Boolean).join(' / ')}` : ''} × ${line.qty}` : '';
    });
    const text = [t('bagMessage'), lines.filter(Boolean).join('\n'), [co.elements.name.value.trim(), co.elements.address.value.trim()].filter(Boolean).join('\n')].join('\n\n');
    $('#checkoutHelp').href = `https://wa.me/${contact().whatsapp}?text=${encodeURIComponent(text)}`;
    showErr(t({ country: 'errSmsCountry', unsent: 'errSmsUnsent' }[reason] || 'errSmsBusy'), reason !== 'country', true);
  }
  function askCode({ reason, phone, wait, channel, siteKey }) {
    const sms = channel === 'sms';
    if (sms) {
      if (reason === 'robot') return askGoogle(siteKey);
      $('#phoneCodeSkip').hidden = true;
      $('#phoneCodeSent').dataset.s = 'smsSent';
      $('#phoneCodeLabel').dataset.s = 'smsLabel';
      ['#phoneCodeSent', '#phoneCodeLabel'].forEach((id) => { $(id).textContent = t($(id).dataset.s); });
      if (['country', 'busy', 'unsent'].includes(reason)) return smsProblem(reason);
    }
    codeBox.hidden = false;
    co.classList.add('is-code');
    if (phone) $('#phoneCodeTo').textContent = phone;
    codeBox.firstElementChild.hidden = reason === 'unsent';
    if (Number.isFinite(wait)) {
      const until = Date.now() + wait * 1000;
      const tick = () => {
        const seconds = Math.ceil((until - Date.now()) / 1000);
        codeResend.disabled = seconds > 0;
        codeResend.textContent = seconds > 0 ? t('codeResendIn').replace('{seconds}', seconds) : t('codeResend');
        if (seconds <= 0) clearInterval(codeTimer);
      };
      clearInterval(codeTimer);
      codeTimer = setInterval(tick, 1000);
      tick();
    }
    const problem = { wrong: 'errCode', expired: 'errCodeExpired', unsent: 'errCodeUnsent' }[reason];
    if (problem) showErr(t(problem), false);
    if (reason !== 'sent') co.elements.phoneCode.value = '';
    bad('phoneCode', reason === 'wrong');
    co.elements.phoneCode.focus();
  }
  let codeChoice = null;
  function submitCode(choice) {
    codeChoice = choice;
    resending = !!choice.phoneResend;
    co.requestSubmit();
  }
  codeResend?.addEventListener('click', () => submitCode({ phoneResend: true }));
  $('#phoneCodeSkip')?.addEventListener('click', () => submitCode({ phoneSkip: true }));
  $('#phoneCodeEdit')?.addEventListener('click', () => {
    if (submitting || pendingOrder) return;
    closeCode();
    coErr.hidden = true;
    co.elements.phone.focus();
  });

  function showBag() {
    if (!drawer || pendingOrder) return;
    co.hidden = true;
    done.hidden = true;
    waitBox.hidden = true;
    resetRobot();
    renderCart();
  }
  function openCheckout() {
    if (!co || !cart.length || (!pendingOrder && !cart.every(lineOk))) return;
    done.hidden = true;
    waitBox.hidden = true;
    co.hidden = false;
    renderCart();
    if (!pendingOrder) {
      coErr.hidden = true;
      coStarted = Date.now();
      try {
        const saved = JSON.parse(localStorage.getItem('sama-customer') || '{}');
        [...fields.slice(0, 3), 'deliveryZone'].forEach((key) => {
          if (saved[key] && !co.elements[key].value) co.elements[key].value = saved[key];
        });
      } catch (error) {}
      quoteOverride = null;
      renderAmounts();
      resetRobot();
      co.scrollTop = 0;
      co.querySelector('.checkout__title').focus({ preventScroll: true });
    }
  }
  function status() {
    if (!robot) return;
    const checked = !!captcha;
    robot.classList.toggle('is-working', robotBusy);
    robot.classList.toggle('is-ok', checked);
    robot.setAttribute('aria-checked', String(checked));
    robot.setAttribute('aria-busy', String(robotBusy));
    robot.querySelector('.robot__label').textContent = t(robotBusy ? 'robotWorking' : checked ? 'robotOk' : 'robot');
    const asking = co.classList.contains('is-asking');
    coSubmit.disabled = submitting || asking || (!checked && !pendingOrder) || (pendingOrder && Date.now() >= pendingOrder.captcha.exp);
    coSubmit.classList.toggle('is-busy', submitting || asking);
    coSubmit.querySelector('[data-s]').textContent = t(submitting || asking ? 'sending' : 'confirmOrder');
    co.setAttribute('aria-busy', String(submitting));
    fields.forEach((key) => { co.elements[key].readOnly = submitting || !!pendingOrder; });
    co.elements.deliveryZone.disabled = submitting || !!pendingOrder;
    co.elements.phoneCode.readOnly = submitting || !!pendingOrder;
    co.querySelector('[data-checkout-close]').disabled = submitting || !!pendingOrder;
    drawer.querySelector('button[data-cart-close]').disabled = submitting;
  }
  function resetRobot() {
    closeCode();
    generation++;
    captcha = null;
    robotBusy = false;
    robot?.classList.remove('is-bad');
    status();
  }

  // compact SHA-256 (hex) for the proof-of-work; ~1 µs per hash, so 15 bits ≈ 30 ms of work
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256Bytes(str) {
    const m = new TextEncoder().encode(str); const l = m.length; const padded = new Uint8Array(((l + 9 + 63) >> 6) << 6);
    padded.set(m); padded[l] = 0x80; const dv = new DataView(padded.buffer); dv.setUint32(padded.length - 4, l * 8, false);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]); const w = new Uint32Array(64);
    for (let i = 0; i < padded.length; i += 64) {
      for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4, false);
      for (let j = 16; j < 64; j++) { const a = w[j-15], b = w[j-2]; const s0 = ((a>>>7)|(a<<25)) ^ ((a>>>18)|(a<<14)) ^ (a>>>3); const s1 = ((b>>>17)|(b<<15)) ^ ((b>>>19)|(b<<13)) ^ (b>>>10); w[j] = (w[j-16] + s0 + w[j-7] + s1) >>> 0; }
      let [a,b,c,d,e,f,g,h] = H;
      for (let j = 0; j < 64; j++) { const S1 = ((e>>>6)|(e<<26)) ^ ((e>>>11)|(e<<21)) ^ ((e>>>25)|(e<<7)); const ch = (e & f) ^ (~e & g); const t1 = (h + S1 + ch + K[j] + w[j]) >>> 0; const S0 = ((a>>>2)|(a<<30)) ^ ((a>>>13)|(a<<19)) ^ ((a>>>22)|(a<<10)); const mj = (a & b) ^ (a & c) ^ (b & c); const t2 = (S0 + mj) >>> 0; h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0; }
      H[0] = (H[0]+a)>>>0; H[1] = (H[1]+b)>>>0; H[2] = (H[2]+c)>>>0; H[3] = (H[3]+d)>>>0; H[4] = (H[4]+e)>>>0; H[5] = (H[5]+f)>>>0; H[6] = (H[6]+g)>>>0; H[7] = (H[7]+h)>>>0;
    }
    return H;
  }
  const leadingZeroBits = (H) => { let z = 0; for (const word of H) { if (word === 0) { z += 32; continue; } z += Math.clz32(word); break; } return z; };

  const breathe = () => new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => { port1.close(); resolve(); };
    port2.postMessage(0);
  });
  async function solveRobot() {
    if (robotBusy || pendingOrder || (captcha && Date.now() < captcha.exp)) return;
    resetRobot();
    const version = generation;
    robotBusy = true;
    status();
    try {
      const { response, data } = await request('/api/orders?challenge=1', { headers: { accept: 'application/json' }, cache: 'no-store' });
      if (!response.ok || typeof data?.seed !== 'string' || typeof data.sig !== 'string' ||
          !Number.isInteger(data.bits) || data.bits < 1 || data.bits > 24 || data.exp <= Date.now()) throw new Error('challenge');
      let nonce = 0, rested = performance.now();
      while (version === generation && Date.now() < data.exp) {
        if (leadingZeroBits(sha256Bytes(data.seed + nonce)) >= data.bits) {
          captcha = { seed: data.seed, exp: data.exp, sig: data.sig, nonce };
          $('#phoneNote').hidden = data.check !== 'sms';
          coErr.hidden = true;
          break;
        }
        nonce++;
        // Let the page breathe. Timers nearly stop when the customer switches apps; messages do not.
        if (nonce % 256 === 0 && performance.now() - rested > 20) { await breathe(); rested = performance.now(); }
      }
      if (version === generation && !captcha) throw new Error('challenge');
    } catch (error) {
      if (version === generation) {
        robot.classList.add('is-bad');
        showErr(t('errNet'), false);
      }
    } finally {
      if (version === generation) { robotBusy = false; status(); }
    }
  }
  if (robot) {
    robot.addEventListener('click', solveRobot);
    robot.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        solveRobot();
      }
    });
  }
  function showErr(msg, focus = true, chat = false) {
    coErr.textContent = msg;
    coErr.hidden = false;
    $('#checkoutHelp').hidden = !chat;
    if (focus) coErr.focus();
  }
  function bad(key, on) {
    const input = co.elements[key];
    input.closest('.field')?.classList.toggle('is-bad', on);
    input.setAttribute('aria-invalid', String(on));
  }
  function invalid(key, message) {
    closeCode();
    bad(key, true);
    showErr(t(message), false);
    co.elements[key].focus();
  }

  if (co) co.elements.deliveryZone.addEventListener('change', () => {
    quoteOverride = null;
    bad('deliveryZone', false);
    renderAmounts();
  });
  $('#downloadInvoice')?.addEventListener('click', () => {
    if (receiptOrder) sales.downloadInvoice(receiptOrder);
  });

  if (co) co.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting) return;
    const f = co.elements;
    const choice = codeChoice;
    codeChoice = null;
    if (!pendingOrder) {
      [...fields.slice(0, 3), 'deliveryZone'].forEach((key) => bad(key, false));
      const name = f.name.value.trim(), phone = normalizedPhone(f.phone.value.trim());
      const address = f.address.value.trim(), notes = f.notes.value.trim();
      if (name.length < 2) return invalid('name', 'errName');
      if (phone.replace(/\D/g, '').length < 7) return invalid('phone', 'errPhone');
      const deliveryZone = f.deliveryZone.value;
      if (!sales.zones.includes(deliveryZone)) return invalid('deliveryZone', 'errDelivery');
      if (address.length < 6) return invalid('address', 'errAddress');
      if (!cart.length || !cart.every(lineOk)) return showErr(t('errUnavailable'));
      if (!captcha || Date.now() >= captcha.exp) {
        resetRobot();
        return showErr(t('errExpired'));
      }
      if (Date.now() - coStarted < 2500) {
        return showErr(t('errWait'));
      }
      let proof = choice || {};
      if (!codeBox.hidden && !choice) {
        const phoneCode = normalizedPhone(f.phoneCode.value).replace(/\D/g, '');
        if (phoneCode.length !== 6) return askCode({ reason: 'wrong' });
        proof = { phoneCode };
      }
      const items = cart.map(({ id, size, color, qty }) => ({ id, size, color, qty }));
      const quote = quoteOverride || cartQuote(deliveryZone);
      pendingOrder = { name, phone, address, notes, lang: lang(), items, deliveryZone, quote, captcha, started: coStarted, website: f.website.value, ...(replaces ? { replaces } : {}), ...proof };
    }
    if (Date.now() >= pendingOrder.captcha.exp) {
      showErr(t('errPending'), true, true);
      coSubmit.disabled = true;
      return;
    }
    coErr.hidden = true;
    $('#checkoutHelp').hidden = true;
    submitting = true;
    status();
    try {
      const { response, data } = await request('/api/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(pendingOrder)
      }, 15000);
      if (!response.ok) {
        if (response.status >= 500) throw new Error('order receipt unknown');
        pendingOrder = null;
        if (data?.code === 'quote_changed' && data.quote) {
          quoteOverride = data.quote;
          renderAmounts();
          loadLive(true).then((updated) => { if (updated) renderAll(false); });
          return showErr(t('quoteChanged'));
        }
        if (data?.code === 'verify_phone') return askCode(data);
        if (data?.code === 'limit') return showErr(t('errLimit'), false, true);
        if (data?.code === 'captcha') {
          resetRobot();
          return showErr(t('errExpired'));
        }
        if (data?.code === 'stock' && data.id && Number.isSafeInteger(data.available)) {
          if (typeof data.size === 'string' && variantStock[data.id]) variantStock[data.id][data.size + '|' + data.color] = data.available;
          else available[data.id] = data.available;
          renderCart(); refreshAvailability();
          const product = byId(data.id);
          return showErr((product ? [name(product), data.size].filter(Boolean).join(' · ') + ' · ' : '') + t('stockAdjusted'));
        }
        if (response.status === 409 && data?.id) {
          const p = byId(data.id);
          loadLive().then((updated) => { if (updated) renderAll(false); });
          return showErr(`${p ? name(p) : ''} ${t('errStock')}`);
        }
        if (['name', 'phone', 'address', 'deliveryZone', 'notes'].includes(data?.field)) {
          return invalid(data.field, { name: 'errName', phone: 'errPhone', address: 'errAddress', deliveryZone: 'errDelivery', notes: 'errNotes' }[data.field]);
        }
        return showErr(t(data?.field === 'items' ? 'errUnavailable' : 'errNet'));
      }
      if (data?.verify) {
        const { name, phone, address, notes, lang: orderLang, deliveryZone, captcha: { seed } } = pendingOrder;
        const { ref, number, expires } = data.verify;
        if (typeof ref !== 'string' || !/^\d{7,15}$/.test(number) || !Number.isFinite(expires)) throw new Error('order receipt unknown');
        pendingOrder = null;
        setWaiting({ seed, ref, number, expires, name, phone, address, notes, lang: orderLang, deliveryZone });
        replaces = '';
        showWait();
        return;
      }
      if (typeof data?.ref !== 'string' || !data.ref) throw new Error('order receipt unknown');
      const customer = pendingOrder;
      pendingOrder = null;
      showDone(data, customer, customer.phoneCode || data.phoneVerified ? 'code' : '');
    } catch (error) {
      showErr(t('errRetry'), true, true);
    } finally {
      submitting = false;
      status();
    }
  });

  function showDone(data, { name, phone, address, lang: orderLang, deliveryZone }, proof) {
    receiptOrder = { ...data, name, address, lang: orderLang };
    try { localStorage.setItem('sama-customer', JSON.stringify({ name, phone, address, deliveryZone })); } catch (error) {}
    setWaiting(null);
    replaces = '';
    quoteOverride = null;
    cart = [];
    save();
    co.hidden = true;
    waitBox.hidden = true;
    done.hidden = false;
    renderCart();
    refreshAvailability();
    $('#doneRef').textContent = data.ref;
    // The message proves the phone number, unless a code or an earlier message already did.
    $('#donePhone').textContent = phone;
    $('#doneStep').hidden = $('#doneNote').hidden = !!proof;
    $('#doneSub').hidden = !proof;
    $('#doneSub').dataset.s = proof === 'message' ? 'waitVerified' : 'doneSub';
    $('#doneSub').textContent = t($('#doneSub').dataset.s);
    $('#doneWa').hidden = proof === 'message';
    $('#doneWa').href = `https://wa.me/${contact().whatsapp}?text=${encodeURIComponent(orderText(receiptOrder))}`;
    done.querySelector('h4').focus({ preventScroll: true });
    resetRobot();
  }

  /* Orders that wait for a WhatsApp message. Phones often reload the page after a visit to WhatsApp,
     so the waiting order is remembered on this device. */
  function setWaiting(value) {
    waiting = value;
    clearTimeout(waitTimer);
    try {
      if (value) localStorage.setItem('sama-waiting', JSON.stringify(value));
      else localStorage.removeItem('sama-waiting');
    } catch (error) {}
  }
  // A reloaded page has an empty form.
  function refill(order) {
    [...fields, 'deliveryZone'].forEach((key) => { if (!co.elements[key].value) co.elements[key].value = order[key] || ''; });
  }
  function waitNote(key, problem = false) {
    $('#waitMessage').dataset.key = key;
    $('#waitMessage').textContent = t(key);
    $('#waitStatus').classList.toggle('is-problem', problem);
  }
  function showWait() {
    co.hidden = done.hidden = true;
    waitBox.hidden = false;
    renderCart();
    $('#waitRef').textContent = waiting.ref;
    $('#waitPhone').textContent = waiting.phone;
    const text = t('waitMessage').replaceAll('{order}', waiting.ref);
    $('#waitLink').href = `https://wa.me/${waiting.number}?text=${encodeURIComponent(text.includes(waiting.ref) ? text : text + ' ' + waiting.ref)}`;
    waitNote('waitStatus');
    waitBox.scrollTop = 0;
    waitBox.querySelector('h4').focus({ preventScroll: true });
    askWaiting();
  }
  async function askWaiting() {
    clearTimeout(waitTimer);
    const order = waiting;
    if (!order || document.hidden) return;
    let answer = null;
    try {
      const { response, data } = await request('/api/orders?waiting=' + order.seed, { headers: { accept: 'application/json' }, cache: 'no-store' });
      if (response.ok) answer = data;
    } catch (error) {}
    if (waiting !== order) return;
    if (typeof answer?.ref === 'string') {
      showDone(answer, order, 'message');
      if (dialog !== drawer) openDialog(drawer);
      return;
    }
    if (answer?.state === 'expired' || answer?.state === 'stock') {
      const shown = !waitBox.hidden;
      refill(order);
      setWaiting(null);
      replaces = order.seed;
      if (!shown) return;
      waitBox.hidden = true;
      openCheckout();
      if (co.hidden) showBag();
      await refreshAvailability();
      return showErr(t(answer.state === 'stock' ? 'stockAdjusted' : 'waitExpired'));
    }
    if (answer?.state) waitNote(answer.state === 'number' ? 'waitNumber' : 'waitStatus', answer.state === 'number');
    clearTimeout(waitTimer);
    waitPolls++;
    waitTimer = setTimeout(askWaiting, waitPolls < 60 ? 3000 : 10000);
  }
  document.addEventListener('visibilitychange', () => { if (waiting && !document.hidden) { waitPolls = 0; askWaiting(); } });
  $('#waitEdit')?.addEventListener('click', () => {
    if (!waiting) return;
    replaces = waiting.seed;
    refill(waiting);
    setWaiting(null);
    if (cart.length) openCheckout();
    else showBag();
  });
  if (waitBox) {
    try {
      const saved = JSON.parse(localStorage.getItem('sama-waiting') || 'null');
      if (/^[a-f0-9]{24}$/.test(saved?.seed) && saved.expires > Date.now() && /^\d{7,15}$/.test(saved.number)) waiting = saved;
      else localStorage.removeItem('sama-waiting');
    } catch (error) {}
  }

  /** The order as the customer sends it to the shop, so both sides have it in the chat. */
  function orderText(order) {
    const ar = order.lang === 'ar';
    const lines = order.items.map((item) => {
      const option = [item.size, (ar ? item.color_ar : item.color_en) || item.color].filter(Boolean).join(' / ');
      return `• ${(ar ? item.name_ar : item.name_en) || item.id}${option ? ` — ${option}` : ''} × ${item.qty}`;
    });
    return [t('orderMessage').replaceAll('{order}', order.ref), lines.join('\n'),
      sales.priceLines(order, order.lang).map(([label, amount]) => `${label}: ${amount}`).join('\n'),
      [order.name, order.address].join('\n')].join('\n\n');
  }

  /* ---------------- size guide ---------------- */
  // Every measurement is a text the owner can edit in the dashboard: columns are separated by "|".
  const SIZE_TABLES = [
    { columns: 'sizeColumns', rows: { S: 'sizeS', M: 'sizeM', L: 'sizeL', XL: 'sizeXL', 'S/M': 'sizeSM', 'L/XL': 'sizeLXL' } },
    { columns: 'shoeColumns', rows: { '36-37': 'shoe36', '38-39': 'shoe38', '40-41': 'shoe40' } }
  ];
  const cells = (key) => t(key).split('|').map((cell) => esc(cell.trim()));
  function sizeGuide(p) {
    const tables = SIZE_TABLES.map(({ columns, rows }) => {
      const known = (p.sizes || []).map((size) => [size, rows[size.trim().toUpperCase().replace(/[–—]/g, '-')]]).filter(([, key]) => key);
      return known.length ? `<table><thead><tr>${cells(columns).map((cell) => `<th scope="col">${cell}</th>`).join('')}</tr></thead><tbody>${
        known.map(([size, key]) => `<tr><th scope="row" dir="ltr">${esc(size)}</th>${cells(key).map((cell) => `<td dir="ltr">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
    }).join('');
    if (!tables) return '';
    const open = quickBody.querySelector('.size-guide')?.dataset.product === p.id && quickBody.querySelector('.size-guide').open;
    return `<details class="size-guide" data-product="${esc(p.id)}" ${open ? 'open' : ''}><summary>${tx('sizeGuide')}</summary>${tables}<p>${tx('sizeGuideNote')}</p></details>`;
  }

  /* ---------------- quick view ---------------- */
  let q = { id: null, size: null, color: null, qty: 1, img: 0 };
  function openQuick(id) {
    const p = byId(id); if (!p || !quick) return;
    quickBody.scrollTop = 0;
    quickBody.querySelector('.size-guide')?.removeAttribute('open');
    q = { id, ...firstOption(p), qty: 1, img: 0 };
    renderQuick();
    openDialog(quick);
    for (const color of p.colors || []) if (colorPhoto(p, color)) new Image().src = colorPhoto(p, color);
  }
  function closeQuick() { closeDialog(quick); }
  function renderQuick() {
    const p = byId(q.id); if (!p) return;
    const own = colorPhoto(p, q.color);
    const main = own && Object.values(p.colorImgs).includes(p.img) ? '' : p.img;
    const gallery = [own, main, ...(p.imgs || [])].filter(Boolean);
    const out = isOut(p);
    const left = (size, color) => optionAvailable(p.id, size, color) > 0;
    const sizeOut = size => !out && !(p.colors?.length ? p.colors : ['']).some(color => left(size, color));
    const colorOut = color => !out && !left(q.size, color);
    const optionOut = out || !left(q.size, q.color);
    const limit = Math.max(1, Math.min(MAX_LINE, availableToAdd(p.id, q.size, q.color)));
    q.qty = Math.min(limit, q.qty);
    const bagLimit = !optionOut && availableToAdd(p.id, q.size, q.color) === 0;
    const scroll = quickBody.scrollTop;
    const control = document.activeElement?.closest('[data-size],[data-color],[data-qimg],[data-qq]');
    const focus = control && Object.entries(control.dataset)[0];
    quickBody.innerHTML = `
      <div class="quick__img" style="background-image:url(&quot;${esc(q.img || own ? small(gallery[q.img]) : thumb(p))}&quot;)">
        <img src="${esc(gallery[q.img] || p.img)}" alt="${esc(name(p))}${own && !q.img ? ` · ${esc(colorName(q.color))}` : ''}" decoding="async" />
        ${badge(p)}
        ${gallery.length > 1 ? `<div class="quick__thumbs">${gallery.map((g, i) => `<button type="button" class="${i === q.img ? 'is-on' : ''}" data-qimg="${i}" aria-label="${esc(t('mainPhoto').replaceAll('{count}', String(i + 1)))}"><img src="${esc(small(g))}" alt="" loading="lazy" decoding="async" /></button>`).join('')}</div>` : ''}
      </div>
      <div class="quick__info">
        <p class="eyebrow">${daisy('eyebrow__d')}<span>${esc(catName(p.cat))}</span></p>
        <h3 class="quick__title">${esc(name(p))}</h3>
        <p class="quick__price">${money(p.price)}${onSale(p) ? ` <s>${money(p.old)}</s>` : ''}</p>
        <p class="quick__desc">${esc(p['d' + lang()] || p.den || '')}</p>
        ${(p.sizes || []).length ? `<div class="opt"><span class="opt__label">${tx('size')}</span><div class="opt__row">${p.sizes.map(s => `<button type="button" class="opt__pill ${s === q.size ? 'is-on' : ''} ${sizeOut(s) ? 'is-out' : ''}" data-size="${esc(s)}" ${sizeOut(s) ? `disabled aria-label="${esc(s)} · ${tx('soldout')}"` : ''}>${esc(s)}</button>`).join('')}</div></div>` : ''}
        ${sizeGuide(p)}
        ${(p.colors || []).length ? `<div class="opt"><span class="opt__label">${tx('color')} · ${esc(colorName(q.color))}</span><div class="opt__row">${p.colors.map(c => `<button type="button" class="opt__dot ${c === q.color ? 'is-on' : ''} ${colorOut(c) ? 'is-out' : ''}" data-color="${esc(c)}" style="--c:${colorHex(c)}" aria-label="${esc(colorName(c))}${colorOut(c) ? ` · ${tx('soldout')}` : ''}" ${colorOut(c) ? 'disabled' : ''}></button>`).join('')}</div></div>` : ''}
        <div class="quick__row">
          <div class="qty qty--lg"><button type="button" data-qq="-1" aria-label="${tx('qtyDown')}">−</button><span>${q.qty}</span><button type="button" data-qq="1" aria-label="${tx('qtyUp')}" ${q.qty >= limit ? 'disabled' : ''}>+</button></div>
          <button class="btn btn--dark quick__add" type="button" data-quick-add ${optionOut || bagLimit ? 'disabled' : ''}><span>${optionOut ? tx('soldout') : bagLimit ? tx('stockLimitShort') : `${tx('add')} · <bdi dir="ltr">${money(p.price * q.qty)}</bdi>`}</span></button>
        </div>
        <p class="quick__note">${tx('shopNote')}</p>
      </div>`;
    quickBody.scrollTop = scroll;
    if (focus) {
      const next = [...quickBody.querySelectorAll('[data-size],[data-color],[data-qimg],[data-qq]')]
        .find((item) => item.dataset[focus[0]] === focus[1] && !item.disabled);
      next?.focus({ preventScroll: true });
    }
  }

  /* ---------------- events ---------------- */
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-cat],[data-cat-go],[data-add],[data-quick],[data-qty],[data-size],[data-color],[data-qq],[data-qimg],[data-quick-add],[data-cart-open],[data-cart-close],[data-quick-close],[data-cart-clear],[data-checkout-open],[data-checkout-close]');
    if (!el) return;
    const d = el.dataset;
    if (d.cat !== undefined && el.classList.contains('chip')) { filter = d.cat; renderChips(); renderGrid(); return; }
    if (d.cat !== undefined && el.classList.contains('ccard')) { goShop(d.cat); return; }
    if (d.catGo !== undefined) { e.preventDefault(); goShop(d.catGo); return; }
    if (d.add !== undefined) {
      e.preventDefault();
      const product = byId(d.add);
      if (mobile.matches && (product?.sizes?.length > 1 || product?.colors?.length > 1)) openQuick(d.add);
      else add(d.add);
      return;
    }
    if (d.quick !== undefined) { openQuick(d.quick); return; }
    if (d.qty !== undefined) { const [i, dq] = d.qty.split(':').map(Number); if (!cart[i]) return; setQty(i, dq === -999 ? 0 : cart[i].qty + dq); return; }
    if (d.size !== undefined) {
      q.size = d.size;
      const product = byId(q.id);
      if (product && optionAvailable(q.id, q.size, q.color) === 0) { q.color = firstOption(product, q.size).color; q.img = 0; }
      renderQuick(); return;
    }
    if (d.color !== undefined) { if (colorPhoto(byId(q.id), d.color)) q.img = 0; q.color = d.color; renderQuick(); return; }
    if (d.qimg !== undefined) { q.img = Number(d.qimg); renderQuick(); return; }
    if (d.qq !== undefined) { q.qty = Math.min(MAX_LINE, Math.max(1, q.qty + Number(d.qq))); renderQuick(); return; }
    if (d.quickAdd !== undefined) { add(q.id, q.size, q.color, q.qty, true); openCart(); return; }
    if (d.cartOpen !== undefined) { e.preventDefault(); openCart(); return; }
    if (d.cartClose !== undefined) {
      closeCart();
      if (!dialog && el.getAttribute('href') === '#shop') { e.preventDefault(); goShop('all'); }
      return;
    }
    if (d.quickClose !== undefined) { closeQuick(); return; }
    if (d.cartClear !== undefined) { clear(); return; }
    if (d.checkoutOpen !== undefined) { openCheckout(); return; }
    if (d.checkoutClose !== undefined && !pendingOrder) {
      showBag();
      drawer.querySelector('[data-checkout-open]')?.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', (event) => {
    if (!dialog) {
      const card = event.target.closest?.('[data-collection-card][role="link"]');
      if (card && event.key === 'Enter') { event.preventDefault(); card.click(); }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (dialog === drawer) closeCart();
      else closeQuick();
    }
    if (event.key !== 'Tab') return;
    const choices = [...dialog.querySelectorAll('button, a[href], input, textarea, select, [tabindex="0"]')]
      .filter((node) => !node.disabled && node.tabIndex >= 0 && node.getClientRects().length);
    if (!choices.length) { event.preventDefault(); return; }
    const first = choices[0], last = choices.at(-1), active = document.activeElement;
    if (event.shiftKey && (active === first || !choices.includes(active))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault(); first.focus();
    }
  });

  function goShop(cat) {
    if (!grid) { location.href = `./#shop`; return; }
    filter = D.cats.some(c => c.id === cat) ? cat : 'all';
    renderChips(); renderGrid();
    const target = document.getElementById('shop');
    if (window.__lenis) window.__lenis.scrollTo(target, { offset: -10, duration: 1.2, force: true }); else target.scrollIntoView({ behavior: 'smooth' });
  }

  function renderCollectionLinks() {
    const choices = D.about?.collectionTargets || {};
    const valid = new Set(D.cats.map((c) => c.id));
    document.querySelectorAll('[data-collection-card]').forEach((card) => {
      const key = card.dataset.collectionCard;
      const setting = choices[key];
      const category = valid.has(setting) ? setting : sales.collectionCards[key].category;
      if (card.matches('[role="link"]')) card.dataset.cat = category;
      else if (category) {
        card.dataset.catGo = category;
        if (card.matches('a')) card.href = '#shop';
      } else {
        delete card.dataset.catGo;
        card.href = '#bridal';
      }
    });
  }

  function renderContactLinks() {
    const { whatsapp, instagram } = contact();
    document.querySelectorAll('[data-store-whatsapp]').forEach(link => {
      const base = new URL(link.href);
      link.href = 'https://wa.me/' + whatsapp + base.search;
    });
    document.querySelectorAll('[data-store-instagram]').forEach(link => {
      link.href = 'https://instagram.com/' + instagram;
      if (link.hasAttribute('aria-label')) link.setAttribute('aria-label', withStoreHandle(link.getAttribute('aria-label')));
    });
    document.querySelectorAll('[data-store-handle], [data-i18n="contact.instagramHandle"]').forEach(node => {
      node.textContent = withStoreHandle(node.hasAttribute('data-store-handle') ? '@' + DEFAULT_CONTACT.instagram : node.textContent);
    });
    document.querySelectorAll('[data-store-phone]').forEach(link => {
      link.href = 'tel:+' + whatsapp;
      link.textContent = whatsapp === DEFAULT_CONTACT.whatsapp ? '+961 76 910 051' : '+' + whatsapp;
    });
  }

  /* ---------------- public ---------------- */
  function renderAll(animate) {
    renderStatic(); renderContactLinks(); renderCollectionLinks(); renderChips(); renderGrid(animate); renderOffers(); renderAbout(); renderCart(); status();
    if (waiting && !waitBox.hidden) $('#waitMessage').textContent = t($('#waitMessage').dataset.key || 'waitStatus');
    if (quick && quick.classList.contains('is-open')) renderQuick();
  }
  window.SamaShop = { setLang: () => renderAll(false), openCart, add, get data() { return D; }, get live() { return live; } };

  // Google Maps is heavy, so load it only when the visitor gets close to it.
  const map = document.querySelector('iframe[data-map-src]');
  if (map) {
    const showMap = () => { map.src = map.dataset.mapSrc; };
    if (!('IntersectionObserver' in window)) showMap();
    else new IntersectionObserver((entries, observer) => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect(); showMap();
    }, { rootMargin: '500px' }).observe(map.parentElement);
  }

  // First paint from the seed so nothing is empty, then swap to the live catalogue.
  renderAll(false);
  // Back from WhatsApp in a reloaded page: show the order where the customer left it.
  if (waiting) { showWait(); openDialog(drawer); }
  Promise.all([loadLive(), loadAvailability()]).then(([ok, stockChanged]) => {
    if (!ok && !stockChanged) return;
    renderAll(false);
    if (window.SamaMotion) window.SamaMotion.rebuildText();
  });

  /* ---------------- phone menu ---------------- */
  const nav = $('#nav'), menuButton = $('#navMenu');
  function setMenu(open) {
    if (!nav || !menuButton) return;
    nav.classList.toggle('is-open', open);
    menuButton.setAttribute('aria-expanded', String(open));
  }
  menuButton?.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  document.addEventListener('click', (event) => {
    if (event.target.closest('.nav__links a') || !event.target.closest('#nav')) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && nav?.classList.contains('is-open')) { setMenu(false); menuButton.focus(); }
  });
})();
