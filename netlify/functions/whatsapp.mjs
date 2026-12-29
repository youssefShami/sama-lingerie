// Meta, or Kapso on its behalf, calls this address for every WhatsApp message sent to the store's verification number.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../lib/phone-check.mjs';
import { messagesConnected, receiveMessage } from '../lib/whatsapp-orders.mjs';

const headers = { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' };
const reply = (status, body = '') => new Response(body, { status, headers });
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const list = (value) => Array.isArray(value) ? value : [];

/** Every received message as { id, message }, where id is the number it was sent to. */
function received(body) {
  const meta = list(body?.entry).flatMap((entry) => list(entry?.changes)).filter((change) => change?.field === 'messages')
    .flatMap(({ value }) => list(value?.messages).map((message) => ({ id: value.metadata?.phone_number_id, message })));
  const kapso = (body?.batch === true ? list(body.data) : [body]).filter((item) => item?.message)
    .map((item) => ({ id: item.phone_number_id, message: item.message }));
  return [...meta, ...kapso].filter(({ message }) => message?.kapso?.direction !== 'outbound');
}

export default async function whatsapp(req) {
  if (!messagesConnected()) return reply(404);
  if (req.method === 'GET') {
    // Meta checks the address once, when it is entered in the app.
    const query = new URL(req.url).searchParams, challenge = query.get('hub.challenge') || '';
    return env('SAMA_WHATSAPP_VERIFY_TOKEN') && query.get('hub.mode') === 'subscribe' && /^\w{1,200}$/.test(challenge) &&
      same(query.get('hub.verify_token') || '', env('SAMA_WHATSAPP_VERIFY_TOKEN')) ? reply(200, challenge) : reply(403);
  }
  if (req.method !== 'POST') return reply(405);
  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.length > 1024 * 1024) return reply(413);
  // Only the sender knows the secret, so nobody else can pretend that a message arrived.
  const signed = createHmac('sha256', env('SAMA_WHATSAPP_APP_SECRET')).update(raw).digest('hex');
  const given = req.headers.get('x-webhook-signature') || (req.headers.get('x-hub-signature-256') || '').replace(/^sha256=/, '');
  if (!same(given, signed)) return reply(401);
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return reply(400); }
  try {
    for (const { id, message } of received(body)) {
      if (id !== env('SAMA_WHATSAPP_PHONE_ID') || message?.type !== 'text' || typeof message.text?.body !== 'string') continue;
      await receiveMessage({ from: typeof message.from === 'string' ? message.from.replace(/^\+/, '') : '', text: message.text.body.slice(0, 4096) });
    }
    return reply(200, 'ok');
  } catch (error) {
    // An error answer makes Meta deliver the message again later.
    console.error('WhatsApp message not handled', error?.name);
    return reply(503);
  }
}

export const config = { path: '/api/whatsapp' };
