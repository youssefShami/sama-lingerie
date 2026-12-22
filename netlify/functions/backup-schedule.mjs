import { queueBackup } from '../lib/backups.mjs';

export default async (_req, context) => {
  if (context.deploy.context !== 'production' || !context.deploy.published) return;
  await queueBackup(context, 'Scheduled');
};

export const config = { schedule: '0 */6 * * *' };
