/* What the store register keeps on this device so it can sell without internet. */
(() => {
  'use strict';
  const SALES = 'sama-offline-sales-', STORE = 'sama-offline-store-', DRAFT = 'sama-offline-draft-', USER = 'sama-offline-user';
  const USER_MS = 72 * 3600000;
  const read = key => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
  const drop = key => { try { localStorage.removeItem(key); } catch {} };
  const keys = () => { try { return Object.keys(localStorage); } catch { return []; } };
  const box = staffId => read(SALES + staffId) || { cashier: '', sales: [] };
  function keep(staffId, next) {
    if (!next.sales.length) { drop(SALES + staffId); return; }
    if (!write(SALES + staffId, next)) throw new Error('This device could not save the sale. Do not hand over the items until the internet is back.');
  }

  window.SamaOffline = {
    /** Sales made here that the store server has not recorded yet, oldest first. */
    sales: staffId => box(staffId).sales,
    add(staffId, cashier, sale) {
      const { sales } = box(staffId);
      keep(staffId, { cashier, sales: [...sales.filter(item => item.id !== sale.id), sale] });
    },
    remove(staffId, id) { const saved = box(staffId); keep(staffId, { ...saved, sales: saved.sales.filter(item => item.id !== id) }); },
    mark(staffId, id, problem) {
      const saved = box(staffId);
      keep(staffId, { ...saved, sales: saved.sales.map(item => item.id === id ? { ...item, problem } : item) });
    },
    /** Sales waiting here for other people. Only the person who made a sale can sync it. */
    others(staffId) {
      return keys().filter(key => key.startsWith(SALES) && key !== SALES + staffId).map(key => box(key.slice(SALES.length)))
        .filter(({ sales }) => sales.length).map(({ cashier, sales }) => ({ cashier, count: sales.length }));
    },
    store: staffId => read(STORE + staffId),
    saveStore: (staffId, data) => write(STORE + staffId, data),
    draft: staffId => read(DRAFT + staffId),
    saveDraft: (staffId, draft) => draft ? write(DRAFT + staffId, draft) : drop(DRAFT + staffId),
    /** The person last signed in here, so the register can reopen during an outage. Not proof of identity: syncing needs a real sign-in. */
    user() { const saved = read(USER); return saved && Date.now() - saved.at < USER_MS ? saved.user : null; },
    remember: user => write(USER, { user, at: Date.now() }),
    /** Signing out removes the person and the product list, which can include cost prices. Waiting sales stay. */
    forget() { drop(USER); keys().filter(key => key.startsWith(STORE)).forEach(drop); }
  };

  const worker = new URL('sw.js', document.currentScript.src);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register(worker).catch(() => {});
})();
