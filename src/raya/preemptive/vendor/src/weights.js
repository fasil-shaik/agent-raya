// Hugging Face serves the model. Never send draft content or identifiers with the request.
export const modelURL =
  'https://huggingface.co/ecogpt/preemptive-prompter/resolve/93146c7530f4db39c6145b8b35329e1a63d1cf74/params.json';
export const modelSHA256 = 'ad5a78554ee98dd71531af3a1ac5aca7e0f367c3e9f8aa1fd3de373c7617fddc';
const size = 2_953_651;
const integrity =
  'sha256-' + btoa(String.fromCharCode(...modelSHA256.match(/../g).map((hex) => parseInt(hex, 16))));

async function openCache() {
  // A file URL or a private browser window may have no persistent storage.
  if (!globalThis.crypto?.subtle) return;
  const node = globalThis.process;
  if (node?.versions?.node && node.getBuiltinModule) {
    const fs = node.getBuiltinModule('node:fs/promises');
    const { join } = node.getBuiltinModule('node:path');
    const base = node.env.XDG_CACHE_HOME || join(node.getBuiltinModule('node:os').homedir(), '.cache');
    const dir = join(base, 'preemptive-prompter');
    const file = join(dir, modelSHA256 + '.json');
    return {
      read: () => fs.readFile(file),
      async write(bytes) {
        await fs.mkdir(dir, { recursive: true });
        const temp = file + '.' + crypto.randomUUID();
        try {
          await fs.writeFile(temp, new Uint8Array(bytes), { flag: 'wx' });
          await fs.rename(temp, file);
        } finally {
          await fs.rm(temp, { force: true });
        }
      },
    };
  }
  if (globalThis.caches) {
    const cache = await caches.open('preemptive-prompter');
    return {
      async read() {
        const response = await cache.match(modelURL);
        return response?.arrayBuffer();
      },
      write: (bytes) => cache.put(modelURL, new Response(bytes)),
    };
  }
}

async function valid(bytes) {
  if (bytes?.byteLength !== size) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') === modelSHA256;
}

export async function loadWeights() {
  // Cache failures should not stop an otherwise valid first load.
  const cache = await openCache().catch(() => undefined);
  const cached = await cache?.read().catch(() => undefined);
  const decode = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
  if (cached && (await valid(cached))) return decode(cached);

  if (!globalThis.crypto?.subtle && !('integrity' in Request.prototype))
    throw new Error('This environment cannot verify the model. Open the demo in a modern browser.');

  const response = await fetch(modelURL, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    integrity,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error('Model download failed (HTTP ' + response.status + ').');
  const bytes = await response.arrayBuffer();
  // Fetch enforces integrity even for a local page without Web Crypto.
  if (bytes.byteLength !== size || (globalThis.crypto?.subtle && !(await valid(bytes))))
    throw new Error('Model checksum mismatch.');
  const weights = decode(bytes);
  await cache?.write(bytes).catch(() => {});
  return weights;
}
