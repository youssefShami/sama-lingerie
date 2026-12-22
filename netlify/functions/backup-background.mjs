import { runBackup } from '../lib/backups.mjs';
import { readJSON } from '../lib/validation.mjs';

export default async (req) => {
  if (req.method !== 'POST') return;
  let body;
  try { body = await readJSON(req, 512); } catch { return; }
  await runBackup(body.id, body.token);
};

export const config = { background: true };
