// The shared handlers use Node globals that Supabase's Edge Runtime does not define.
// This file must stay the first import in index.ts.
import { Buffer } from 'node:buffer';
import process from 'node:process';

globalThis.Buffer ??= Buffer;
globalThis.process ??= process;

// The font library behind the PDF invoices sets __proto__, which Deno switches off.
Object.defineProperty(Object.prototype, '__proto__', {
  configurable: true, enumerable: false,
  get() { return Object.getPrototypeOf(this); },
  set(value) {
    if ((typeof value === 'object' || typeof value === 'function') && Object(this) === this) Object.setPrototypeOf(this, value);
  }
});
