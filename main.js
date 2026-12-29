/* =========================================================
   SAMA LINGERIE — motion + i18n
   GSAP 3 + ScrollTrigger + Lenis
   ========================================================= */
(() => {
  'use strict';
  if (!window.gsap || !window.ScrollTrigger) {
    document.documentElement.classList.remove('is-loading');
    document.documentElement.classList.add('motion-off');
    document.querySelector('.hero__sheet')?.remove();
    document.getElementById('langToggle')?.addEventListener('click', () => window.SamaCopy.switchLanguage());
    return;
  }
  gsap.registerPlugin(ScrollTrigger);

  const html = document.documentElement;
  // always start at the top so the preloader + hero intro play from a known state
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (!location.hash) window.scrollTo(0, 0);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isTouch = window.matchMedia('(hover: none)').matches;
  const isRTL = () => html.dir === 'rtl';

  /* ---------------------------------------------------------
     i18n
  --------------------------------------------------------- */
  const copy = window.SamaCopy;

  function applyLang(lang){
    copy.setLanguage(lang, true);
    if (window.SamaShop) window.SamaShop.setLang(lang);
    // re-split animated text and recalc positions
    buildWordReveals();
    buildScrubWords();
    ScrollTrigger.refresh();
  }

  /* ---------------------------------------------------------
     Smooth scroll (Lenis)
  --------------------------------------------------------- */
  let lenis = null;
  if (!reduced && window.Lenis) {
    lenis = new Lenis({ lerp: 0.13, smoothWheel: true, wheelMultiplier: 1.05, syncTouch: false });
    window.__lenis = lenis;
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(t => lenis.raf(t * 1000));
    gsap.ticker.lagSmoothing(0);
  }
  // anchor links
  document.querySelectorAll('a[href^="#"]').forEach(a => {
    a.addEventListener('click', e => {
      const id = a.getAttribute('href');
      if (id.length < 2 || a.hasAttribute('data-cart-close') || a.hasAttribute('data-cat-go')) return;
      const target = document.querySelector(id);
      if (!target) return;
      e.preventDefault();
      if (lenis) lenis.scrollTo(target, { offset: -20, duration: 1.4, force: true });
      else target.scrollIntoView({ behavior: 'smooth' });
    });
  });

  /* ---------------------------------------------------------
     Text splitting helpers
  --------------------------------------------------------- */
  function splitWords(el, wrapInner){
    const text = el.textContent.trim();
    el.innerHTML = '';
    text.split(/\s+/).forEach((w, i) => {
      const span = document.createElement('span');
      span.className = wrapInner ? 'w' : 'sw';
      if (wrapInner) { const inner = document.createElement('i'); inner.textContent = w; span.appendChild(inner); }
      else span.textContent = w;
      el.appendChild(span);
      el.appendChild(document.createTextNode(' '));
    });
  }
  let wordTriggers = [];
  function buildWordReveals(){
    wordTriggers.forEach(t => t.kill()); wordTriggers = [];
    document.querySelectorAll('.reveal-words').forEach(el => {
      splitWords(el, true);
      if (reduced) return;
      const inners = el.querySelectorAll('.w i');
      // already scrolled past (e.g. language switched mid-page): show immediately
      if (el.getBoundingClientRect().top < window.innerHeight * 0.85) { gsap.set(inners, { y: 0, yPercent: 0 }); return; }
      gsap.set(inners, { y: 0, yPercent: 110 }); // y:0 clears the CSS translateY(110%) GSAP would otherwise parse as px
      wordTriggers.push(gsap.to(inners, {
        yPercent: 0, duration: 1.1, ease: 'power4.out', stagger: 0.06,
        scrollTrigger: { trigger: el, start: 'top 85%', toggleActions: 'play none none none' }
      }).scrollTrigger);
    });
  }
  let scrubTriggers = [];
  function buildScrubWords(){
    scrubTriggers.forEach(t => t.kill()); scrubTriggers = [];
    document.querySelectorAll('.scrub-words').forEach(el => {
      splitWords(el, false);
      if (reduced) return;
      const words = el.querySelectorAll('.sw');
      gsap.set(words, { opacity: 0.45 });
      scrubTriggers.push(gsap.to(words, {
        opacity: 1, stagger: 0.08, ease: 'none',
        scrollTrigger: { trigger: el, start: 'top 88%', end: 'bottom 62%', scrub: 0.6 }
      }).scrollTrigger);
    });
  }

  /* ---------------------------------------------------------
     Loader
  --------------------------------------------------------- */
  /* ---------------------------------------------------------
     Loader + hero intro: ONE timeline.
     The hero logo starts at the centre of the viewport over a yellow sheet (the "loader"),
     the bar fills, then the logo glides to its real place while the sheet fades and the rest
     of the hero rises in. Nothing is swapped or re-drawn, so there is no cut.
  --------------------------------------------------------- */
  const sheet = document.getElementById('heroSheet');
  function runLoader(done){
    const logo = document.querySelector('.hero__logoimg');
    if (reduced || !sheet || !logo) { sheet && sheet.remove(); html.classList.remove('is-loading'); done(); return; }
    if (lenis) lenis.stop();
    const bar = sheet.querySelector('.hero__bar i');
    // where the logo will end up vs. the centre of the viewport
    const r = logo.getBoundingClientRect();
    const dx = window.innerWidth / 2 - (r.left + r.width / 2);
    const dy = window.innerHeight / 2 - (r.top + r.height / 2);
    gsap.set(logo, { x: dx, y: dy, scale: 1.1, opacity: 0, transformOrigin: '50% 50%' });
    gsap.set(['.hero__eyebrow', '.hero__tag', '.hero__cta', '.hero__scroll'], { opacity: 0 }); // inline, so dropping the CSS class never pops them in
    const tl = gsap.timeline({ defaults: { ease: 'power3.out' }, onComplete(){ sheet.remove(); if (lenis) lenis.start(); done(); } });
    tl.to(logo, { opacity: 1, duration: .7, ease: 'power2.out' }, .05)
      .to(bar, { width: '100%', duration: 1.0, ease: 'power2.inOut' }, .15)
      .to(bar.parentNode, { opacity: 0, duration: .3 }, 1.05)
      // the glide: logo to its final place, sheet melts away in the same breath
      .to(logo, { x: 0, y: 0, scale: 1, duration: 1.0, ease: 'power3.inOut' }, 1.1)
      .to(sheet, { opacity: 0, duration: .8, ease: 'power2.inOut' }, 1.45)
      .add(() => { html.classList.remove('is-loading'); if (!document.body.classList.contains('is-locked')) lenis?.start(); }, 1.5)
      .from('.hero__eyebrow span', { y: 14, duration: .8 }, 1.55).to('.hero__eyebrow', { opacity: 1, duration: .6 }, 1.55)
      .to('.hero__tag', { opacity: 1, duration: .7 }, 1.7).from('.hero__tag', { y: 18, duration: .9 }, 1.7)
      .to('.hero__cta', { opacity: 1, duration: .6 }, 1.85).from('.hero__cta .btn', { y: 18, duration: .8, stagger: .1 }, 1.85)
      .from('.hero__photo', { y: 40, scale: .92, opacity: 0, duration: 1.1, stagger: .12 }, 1.6)
      .from('.fd', { scale: 0, opacity: 0, duration: 1, ease: 'back.out(1.8)', stagger: .06 }, 1.7)
      .to('.hero__scroll', { opacity: .85, duration: .8 }, 2.2);
  }
  function heroIntro(){ /* folded into runLoader */ }

  /* ---------------------------------------------------------
     Hero scroll
  --------------------------------------------------------- */
  function heroScroll(){
    if (reduced) return;
    const hero = document.getElementById('hero');
    if (!hero) return;
    gsap.timeline({
      scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true }
    })
    .to('.hero__inner', { yPercent: 28, scale: .88, opacity: .2, ease: 'none' }, 0)
    .to('.hero__photo--l', { yPercent: -35, rotate: -12, ease: 'none' }, 0)
    .to('.hero__photo--r', { yPercent: 30, rotate: 12, ease: 'none' }, 0)
    .to('.hero__scroll', { opacity: 0, ease: 'none' }, 0);

    document.querySelectorAll('.fd').forEach(d => {
      const s = parseFloat(d.dataset.speed || .4);
      gsap.to(d, { yPercent: -220 * s, rotate: 90 * s, ease: 'none',
        scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true } });
    });
    // idle float
    document.querySelectorAll('.fd').forEach((d, i) => {
      gsap.to(d, { y: '+=14', duration: 2.4 + i * .3, yoyo: true, repeat: -1, ease: 'sine.inOut' });
    });
    // mouse parallax
    if (!isTouch) {
      const movers = [...document.querySelectorAll('.fd')].map(d => ({ to: gsap.quickTo(d, 'x', { duration: 1.2, ease: 'power3.out' }), s: parseFloat(d.dataset.speed || .4) * 40 }));
      const pl = document.querySelector('.hero__photo--l'), pr = document.querySelector('.hero__photo--r');
      const ql = pl && gsap.quickTo(pl, 'x', { duration: 1.2, ease: 'power3.out' }), qr = pr && gsap.quickTo(pr, 'x', { duration: 1.2, ease: 'power3.out' });
      hero.addEventListener('mousemove', e => {
        const x = e.clientX / window.innerWidth - .5;
        movers.forEach(m => m.to(x * m.s));
        ql && ql(x * -18); qr && qr(x * 18);
      }, { passive: true });
    }
  }

  /* ---------------------------------------------------------
     Nav behaviour
  --------------------------------------------------------- */
  function nav(){
    const el = document.getElementById('nav');
    const wa = document.getElementById('floaters');
    if (document.getElementById('hero')) {
      ScrollTrigger.create({
        trigger: '#hero', start: 'bottom 90px',
        onLeave: () => { el.classList.remove('on-hero'); wa && wa.classList.add('is-in'); },
        onEnterBack: () => { el.classList.add('on-hero'); wa && wa.classList.remove('is-in'); }
      });
      el.classList.add('on-hero');
    } else if (wa) { wa.classList.add('is-in'); }
    // On phones the floating buttons step aside while reading down, so they never cover the products.
    const away = on => { el.classList.toggle('is-hidden', on); html.classList.toggle('nav-away', on); };
    let last = 0;
    ScrollTrigger.create({
      start: 0, end: 'max',
      onUpdate(self){
        const y = self.scroll();
        if (y > 400 && self.direction === 1 && y - last > 4 && !el.classList.contains('is-open')) away(true);
        else if (self.direction === -1) away(false);
        last = y;
      }
    });
  }

  /* ---------------------------------------------------------
     Global progress
  --------------------------------------------------------- */
  function progress(){
    gsap.to('#progressBar', { scaleX: 1, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: .3 } });
    gsap.to('#progressDaisy svg', { rotate: 720, ease: 'none', scrollTrigger: { start: 0, end: 'max', scrub: .3 } });
  }

  /* ---------------------------------------------------------
     Marquees
  --------------------------------------------------------- */
  function marquees(){
    document.querySelectorAll('[data-marquee]').forEach(track => {
      const first = track.children[0];
      // clone enough to fill 2x viewport
      let w = first.getBoundingClientRect().width;
      let n = Math.ceil((window.innerWidth * 2) / Math.max(w, 1)) + 1;
      for (let i = 0; i < n; i++) track.appendChild(first.cloneNode(true));
      if (reduced) return;
      const dir = parseFloat(track.dataset.dir || 1);
      const dist = () => track.children[0].getBoundingClientRect().width;
      const tween = gsap.to(track, {
        x: () => -dist() * dir, ease: 'none', duration: () => dist() / 60, repeat: -1,
        modifiers: { x: gsap.utils.unitize(x => parseFloat(x) % dist()) }
      });
      // scroll velocity influences speed
      let lastTs = 1, settle;
      ScrollTrigger.create({
        onUpdate(self){
          const v = Math.min(Math.abs(self.getVelocity()) / 1200, 3);
          const ts = (1 + v) * (self.direction || 1);
          if (Math.abs(ts - lastTs) > .35) { lastTs = ts; gsap.to(tween, { timeScale: ts, duration: .4, overwrite: true }); }
          clearTimeout(settle); settle = setTimeout(() => { lastTs = 1; gsap.to(tween, { timeScale: 1, duration: 1.2, overwrite: true }); }, 260);
        }
      });
    });
  }

  /* ---------------------------------------------------------
     Reveals (images, cards, parallax)
  --------------------------------------------------------- */
  function reveals(){
    if (reduced) return;
    document.querySelectorAll('.reveal-img').forEach(fig => {
      const media = fig.querySelector('img, iframe');
      const r = getComputedStyle(fig).borderRadius || '28px';
      gsap.set(fig, { clipPath: `inset(0 0 100% 0 round ${r})` });
      gsap.timeline({ scrollTrigger: { trigger: fig, start: 'top 96%', toggleActions: 'play none none none' } })
        .to(fig, { clipPath: `inset(0 0 0% 0 round ${r})`, duration: .9, ease: 'power3.out' })
        .to(media, { scale: 1, duration: 1.3, ease: 'power3.out' }, 0)
        .set(fig, { clipPath: 'none' }); // not clearProps: that would restore the hidden CSS state
    });
    document.querySelectorAll('[data-parallax]').forEach(el => {
      const s = parseFloat(el.dataset.parallax);
      gsap.to(el, { yPercent: s * 100, ease: 'none',
        scrollTrigger: { trigger: el.closest('section') || el, start: 'top bottom', end: 'bottom top', scrub: true } });
    });
    const batch = (sel, vars) => ScrollTrigger.batch(sel, {
      start: 'top 88%', once: true,
      onEnter: els => gsap.to(els, { opacity: 1, y: 0, duration: 1, ease: 'power3.out', stagger: .08, ...vars })
    });
    batch('.step'); batch('.pillars li'); batch('.checklist li', { stagger: .05 }); batch('.fact'); batch('.info div');
  }

  /* ---------------------------------------------------------
     Horizontal pinned collections
  --------------------------------------------------------- */
  function collections(){
    const section = document.querySelector('.hscroll');
    if (!section) return;
    const track = section.querySelector('.hscroll__track');
    const pin = section.querySelector('.hscroll__pin');
    const progress = section.querySelector('.hscroll__progress');
    const bar = section.querySelector('#hProg');
    const daisy = section.querySelector('#hDaisy');
    const cards = section.querySelectorAll('.ccard');
    const grid = window.matchMedia('(max-width: 860px), (hover: none) and (pointer: coarse)');
    let motion;

    function updateLayout(){
      motion?.revert();
      motion = null;
      section.classList.toggle('is-native', reduced && !grid.matches);
      if (grid.matches || reduced) return;

      motion = gsap.context(() => {
        const distance = () => Math.max(0, track.scrollWidth - document.documentElement.clientWidth);
        gsap.to(track, {
          x: () => (isRTL() ? 1 : -1) * distance(),
          ease: 'none',
          scrollTrigger: {
            trigger: section, start: 'top top', end: () => '+=' + distance(), pin, scrub: 1,
            anticipatePin: 1, invalidateOnRefresh: true,
            onUpdate(self){
              gsap.set(bar, { scaleX: self.progress });
              gsap.set(daisy, { x: (isRTL() ? -1 : 1) * self.progress * progress.offsetWidth, rotate: self.progress * 360 });
            }
          }
        });
        gsap.from(cards, {
          y: 60, opacity: 0, duration: 1, ease: 'power3.out', stagger: .08,
          scrollTrigger: { trigger: section, start: 'top 70%', toggleActions: 'play none none none' }
        });
      }, section);
    }

    updateLayout();
    grid.addEventListener('change', () => {
      updateLayout();
      ScrollTrigger.refresh();
    });
  }

  /* ---------------------------------------------------------
     Bridal background word + footer word
  --------------------------------------------------------- */
  function bigWords(){
    if (reduced) return;
    gsap.to('.bridal__bgword', { xPercent: -20, ease: 'none',
      scrollTrigger: { trigger: '.bridal', start: 'top bottom', end: 'bottom top', scrub: true } });
    gsap.from('.footer__big', { yPercent: 40, ease: 'none',
      scrollTrigger: { trigger: '.footer', start: 'top bottom', end: 'bottom bottom', scrub: true } });
    gsap.from('.map__pin', { scale: 0, duration: .8, ease: 'back.out(2)', scrollTrigger: { trigger: '.contact__map', start: 'top 70%', toggleActions: 'play none none none' } });
  }

  /* ---------------------------------------------------------
     Tilt cards + magnetic buttons + cursor
  --------------------------------------------------------- */
  function interactions(){
    if (isTouch || reduced) return;
    document.querySelectorAll('[data-tilt]').forEach(card => {
      card.addEventListener('mousemove', e => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        gsap.to(card, { rotateY: x * 10, rotateX: -y * 10, transformPerspective: 900, duration: .6, ease: 'power3.out' });
      });
      card.addEventListener('mouseleave', () => gsap.to(card, { rotateX: 0, rotateY: 0, duration: .9, ease: 'elastic.out(1,.5)' }));
    });
    document.querySelectorAll('.magnetic').forEach(btn => {
      btn.addEventListener('mousemove', e => {
        const r = btn.getBoundingClientRect();
        gsap.to(btn, { x: (e.clientX - r.left - r.width / 2) * .3, y: (e.clientY - r.top - r.height / 2) * .4, duration: .5, ease: 'power3.out' });
      });
      btn.addEventListener('mouseleave', () => gsap.to(btn, { x: 0, y: 0, duration: .9, ease: 'elastic.out(1,.4)' }));
    });
    const cur = document.getElementById('cursor');
    if (!cur) return;
    const cx = gsap.quickTo(cur, 'x', { duration: .3, ease: 'power3.out' }), cy = gsap.quickTo(cur, 'y', { duration: .3, ease: 'power3.out' });
    window.addEventListener('mousemove', e => { cur.classList.add('is-on'); cx(e.clientX); cy(e.clientY); }, { passive: true });
    document.querySelectorAll('a, button, [data-tilt]').forEach(el => {
      el.addEventListener('mouseenter', () => cur.classList.add('is-hover'));
      el.addEventListener('mouseleave', () => cur.classList.remove('is-hover'));
    });
  }

  /* ---------------------------------------------------------
     Boot
  --------------------------------------------------------- */
  const langBtn = document.getElementById('langToggle');
  if (langBtn) langBtn.addEventListener('click', () => {
    const next = html.lang === 'ar' ? 'en' : 'ar';
    applyLang(next);
    ScrollTrigger.refresh();
  });
  window.SamaMotion = { rebuildText(){ buildWordReveals(); buildScrubWords(); ScrollTrigger.refresh(); } };

  function boot(){
    buildWordReveals();
    buildScrubWords();
    nav(); progress(); marquees(); reveals(); collections(); bigWords(); interactions(); heroScroll();
    runLoader(() => {});
    ScrollTrigger.refresh();
  }
  // Start as soon as the logo + fonts are ready instead of waiting for every photo on the page.
  const logoImg = document.querySelector('.hero__logoimg') || document.querySelector('.loader__logo');
  const ready = logoImg && logoImg.decode ? logoImg.decode().catch(() => {}) : Promise.resolve();
  const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
  // never hold the page hostage to a slow font/CDN: start after 1.6 s at the latest
  const start = () => Promise.race([Promise.all([ready, fontsReady]), new Promise(r => setTimeout(r, 1600))]).then(boot);
  if (document.readyState !== 'loading') start(); else window.addEventListener('DOMContentLoaded', start);
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => ScrollTrigger.refresh(), 200); });
})();
