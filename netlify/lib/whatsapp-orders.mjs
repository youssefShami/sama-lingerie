// Website orders that wait for the customer's WhatsApp message before they reach the dashboard.
// Off unless SAMA_PHONE_CHECK is "message" and the settings below are present. See HOSTING.md.
import { createHash } from 'node:crypto';
import { getSetting, transact } from './db.mjs';
import { managedOrder, placeOrder } from './commerce.mjs';
import { env, internationalPhone } from './phone-check.mjs';

// "login-" keeps waiting orders, which nobody confirmed yet, out of store backups.
const KEY = 'login-waiting-orders-v1';
const WAIT_MS = 60 * 60 * 1000, MOST = 300;

/** Messages can be received. True before the check is switched on, so the connection can be tested first. */
export const messagesConnected = () => !!(env('SAMA_WHATSAPP_PHONE_ID') && env('SAMA_WHATSAPP_APP_SECRET'));
export const messageCheckOn = () => env('SAMA_PHONE_CHECK') === 'message' && messagesConnected() && !!env('SAMA_WHATSAPP_NUMBER');

/** One order number for each checkout, so an edited order keeps the number the customer already has. */
export const waitingRef = (seed, date = new Date()) =>
  'SM-' + date.toISOString().slice(2, 7).replace('-', '') + '-' + createHash('sha256').update('order:' + seed).digest('hex').slice(0, 8).toUpperCase();

const live = (state) => Object.fromEntries(Object.entries(state || {}).filter(([, entry]) => entry.expires > Date.now()));
const change = (operation) => transact(KEY, (state) => {
  const waiting = live(state), result = operation(waiting);
  return { value: waiting, result };
});

export const isWaiting = async (seed) => Object.hasOwn(live(await getSetting(KEY)), seed);

/** Keeps the order until the message comes. Returns false when far too many are waiting. */
export function waitForMessage(order, replaces) {
  return change((waiting) => {
    if (replaces) delete waiting[replaces];
    if (!Object.hasOwn(waiting, order.id) && Object.keys(waiting).length >= MOST) return false;
    waiting[order.id] = { order, expires: Date.now() + WAIT_MS };
    return { ref: order.ref, number: env('SAMA_WHATSAPP_NUMBER').replace(/\D/g, ''), expires: waiting[order.id].expires };
  });
}

/** What the checkout page shows: the saved order, or how the waiting one is doing. */
export async function waitingState(seed) {
  const placed = await managedOrder(seed);
  if (placed) return { placed };
  const entry = live(await getSetting(KEY))[seed];
  return { state: entry ? entry.problem || 'waiting' : 'expired' };
}

const TEXTS = {
  placed: ['✅ Verified! Your order {ref} reached Sama Lingerie. We will message you about the delivery time.', '✅ تم التأكيد! وصل طلبكِ رقم {ref} إلى سما لانجري. سنراسلكِ بخصوص موعد التوصيل.'],
  number: ['This message came from a different number than the one on order {ref}. Send it from the number on your order, or go back to the website and change the number.', 'وصلت هذه الرسالة من رقم مختلف عن الرقم المسجّل في الطلب {ref}. أرسليها من الرقم نفسه، أو عودي إلى الموقع وغيّري الرقم.'],
  stock: ['Sorry, an item in order {ref} just sold out. Go back to the website to change your bag.', 'عذراً، نفدت قطعة من الطلب {ref} للتو. عودي إلى الموقع لتعديل حقيبتكِ.'],
  expired: ['Order {ref} is no longer waiting. Please order again on the website.', 'انتهت مهلة الطلب {ref}. يرجى إعادة الطلب من الموقع.']
};

/** A free answer inside the chat the customer started. Without a token the shop simply does not answer. */
async function answer(to, kind, ref, lang) {
  if (!env('SAMA_WHATSAPP_TOKEN')) return;
  try {
    const response = await fetch(`https://graph.facebook.com/v23.0/${env('SAMA_WHATSAPP_PHONE_ID')}/messages`, {
      method: 'POST', signal: AbortSignal.timeout(6000),
      headers: { authorization: 'Bearer ' + env('SAMA_WHATSAPP_TOKEN'), 'content-type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: TEXTS[kind][lang === 'ar' ? 1 : 0].replace('{ref}', ref) } })
    });
    if (!response.ok) console.error('WhatsApp answer not sent', response.status);
  } catch (error) { console.error('WhatsApp answer not sent', error.name); }
}

/** One incoming WhatsApp message. `from` is empty when the sender hides the number behind a username. */
export async function receiveMessage({ from, text }) {
  const ref = /\bSM-\d{4}-[0-9A-F]{8}\b/i.exec(text)?.[0].toUpperCase();
  if (!ref) return;
  const entry = Object.values(live(await getSetting(KEY))).find(({ order }) => order.ref === ref);
  const phone = /^\d{7,15}$/.test(from || '') ? from : '';
  if (!entry) return; // Unknown, too late, or sent twice: the website shows the customer where the order stands.
  const { order } = entry;
  const settle = (kind) => change((waiting) => {
    const current = waiting[order.id];
    if (!current) return false;
    if (kind === 'placed') { delete waiting[order.id]; return true; }
    const news = current.problem !== kind;
    current.problem = kind;
    return news;
  });
  let kind = 'placed';
  if (phone && phone !== internationalPhone(order.phone)) kind = 'number';
  else {
    const now = new Date().toISOString();
    // A hidden number cannot be compared, so staff see that order as not verified.
    const result = await placeOrder({ ...order, created_at: now, updated_at: now, phoneVerified: !!phone });
    if (result.error) kind = 'stock';
  }
  if (await settle(kind) && phone) await answer(phone, kind, ref, order.lang);
}
