// Meta calls this address for every WhatsApp message sent to the store's verification number.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../lib/phone-check.mjs';
import { messageCheckOn, receiveMessage } from '../lib/whatsapp-orders.mjs';

const headers = { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' };
const reply = (status, body = '') => new Response(body, { status, headers });
const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const list = (value) => Array.isArray(value) ? value : [];

export default async function whatsapp(req) {
  if (!messageCheckOn()) return reply(404);
  if (req.method === 'GET') {
    // Meta checks the address once, when it is entered in the app.
    const query = new URL(req.url).searchParams, challenge = query.get('hub.challenge') || '';
    return query.get('hub.mode') === 'subscribe' && /^\w{1,200}$/.test(challenge) &&
      same(query.get('hub.verify_token') || '', env('SAMA_WHATSAPP_VERIFY_TOKEN')) ? reply(200, challenge) : reply(403);
  }
  if (req.method !== 'POST') return reply(405);
  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.length > 1024 * 1024) return reply(413);
  // Only Meta knows the app secret, so nobody else can pretend that a message arrived.
  const signed = 'sha256=' + createHmac('sha256', env('SAMA_WHATSAPP_APP_SECRET')).update(raw).digest('hex');
  if (!same(req.headers.get('x-hub-signature-256') || '', signed)) return reply(401);
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { return reply(400); }
  try {
    for (const entry of list(body?.entry)) for (const { field, value } of list(entry?.changes)) {
      if (field !== 'messages' || value?.metadata?.phone_number_id !== env('SAMA_WHATSAPP_PHONE_ID')) continue;
      for (const message of list(value.messages)) {
        if (message?.type === 'text' && typeof message.text?.body === 'string') {
          await receiveMessage({ from: typeof message.from === 'string' ? message.from : '', text: message.text.body.slice(0, 4096) });
        }
      }
    }
    return reply(200, 'ok');
  } catch (error) {
    // An error answer makes Meta deliver the message again later.
    console.error('WhatsApp message not handled', error?.name);
    return reply(503);
  }
}

export const config = { path: '/api/whatsapp' };
