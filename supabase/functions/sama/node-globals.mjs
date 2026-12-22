// The shared handlers use Node globals that Supabase's Edge Runtime does not define.
// This file must stay the first import in index.ts.
import { Buffer } from 'node:buffer';
import process from 'node:process';

globalThis.Buffer ??= Buffer;
globalThis.process ??= process;
