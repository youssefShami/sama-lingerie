import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Both pages run the same shop.js, so a missing element in one of them breaks its bag and checkout.
test('the bag and checkout are the same on the home and About pages', async () => {
  const [home, about] = await Promise.all(['index.html', 'about.html'].map(async (file) => {
    const page = (await readFile(new URL('../' + file, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
    return page.match(/<form class="checkout"[\s\S]*?<\/aside>/)[0];
  }));
  assert.equal(about, home);
});
