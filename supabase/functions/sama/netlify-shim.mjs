export function getStore() {
  throw new Error('Netlify storage is unavailable on Supabase.');
}

export async function purgeCache() {
  // The Cloudflare relay does not cache API responses by default.
}
