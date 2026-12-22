import { randomUUID } from 'node:crypto';

function requireData({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

export function supabaseArchive(client) {
  const table = () => client.from('sama_backup_jobs');
  const bucket = client.storage.from('sama-backups');
  const isJob = key => key.startsWith('jobs/');

  async function getWithMetadata(key) {
    const row = requireData(await table().select('value,revision').eq('key', key).maybeSingle());
    return row && { data: row.value, etag: row.revision };
  }

  async function setJSON(key, value, options = {}) {
    const revision = randomUUID();
    if (options.onlyIfNew) {
      const { error } = await table().insert({ key, value, revision });
      if (error?.code === '23505') return { modified: false };
      if (error) throw new Error(error.message);
      return { modified: true };
    }
    if (options.onlyIfMatch) {
      const rows = requireData(await table().update({ value, revision }).eq('key', key)
        .eq('revision', options.onlyIfMatch).select('key'));
      return { modified: rows.length === 1 };
    }
    requireData(await table().upsert({ key, value, revision }));
    return { modified: true };
  }

  return {
    async list({ prefix }) {
      const blobs = [];
      for (let offset = 0; ; offset += 500) {
        const rows = requireData(await table().select('key').like('key', prefix + '%')
          .order('key').range(offset, offset + 499));
        blobs.push(...rows);
        if (rows.length < 500) return { blobs };
      }
    },
    async get(key) {
      if (isJob(key)) return (await getWithMetadata(key))?.data || null;
      const { data, error } = await bucket.download(key);
      if (['404', '400'].includes(String(error?.statusCode)) && /not found/i.test(error.message)) return null;
      if (error) throw new Error(error.message);
      return data.arrayBuffer();
    },
    getWithMetadata,
    async getMetadata(key) {
      const split = key.lastIndexOf('/');
      const filename = key.slice(split + 1);
      const files = requireData(await bucket.list(key.slice(0, split), { search: filename, limit: 10 }));
      return files.some(file => file.name === filename) ? {} : null;
    },
    async set(key, data, options = {}) {
      const { error } = await bucket.upload(key, data, {
        upsert: !options.onlyIfNew, contentType: 'application/octet-stream'
      });
      if (options.onlyIfNew && (String(error?.statusCode) === '409' || /already exists/i.test(error?.message || ''))) {
        return { modified: false };
      }
      if (error) throw new Error(error.message);
      return { modified: true };
    },
    setJSON,
    async delete(key) {
      if (isJob(key)) requireData(await table().delete().eq('key', key));
      else requireData(await bucket.remove([key]));
    }
  };
}
