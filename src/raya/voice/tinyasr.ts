// Local voice input: the TinyASR engine, running in a sandboxed page inside the extension.
//
// The engine needs WebAssembly and workers built from blob URLs, which an ordinary extension page may not have, so it
// lives in a sandbox page (`sandbox/tinyasr.html`) with no extension APIs. The panel keeps one hidden iframe of the
// host page beside it, hands it the recorded clip, and gets the text back. Nothing leaves the machine: the model packs
// are fetched once from the author's host and cached by the browser.
const HOST_PAGE = 'sandbox-host.html';

interface HostWindow extends Window {
  rayaTranscribe?: (bytes: Uint8Array, name?: string, mime?: string) => Promise<{ text: string; ms: number }>;
}

let frame: HTMLIFrameElement | null = null;
let ready: Promise<HostWindow> | null = null;

/** The host iframe, created on first use and kept for the life of the panel. */
function host(): Promise<HostWindow> {
  ready ??= new Promise<HostWindow>((resolve, reject) => {
    const el = document.createElement('iframe');
    el.src = chrome.runtime.getURL(HOST_PAGE);
    el.style.display = 'none';
    el.setAttribute('aria-hidden', 'true');
    el.addEventListener('load', () => {
      const win = el.contentWindow as HostWindow | null;
      if (!win) return reject(new Error('the local voice page did not load'));
      resolve(win);
    });
    el.addEventListener('error', () => reject(new Error('the local voice page did not load')));
    document.body.appendChild(el);
    frame = el;
  });
  return ready;
}

/** Whether the engine can be used at all in this browser. */
export function localVoiceAvailable(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function';
}

/**
 * Turns a recorded clip into text with the local engine. Throws when the engine cannot answer, so the caller can fall
 * back to Chrome's recognizer rather than losing the recording.
 */
export async function transcribeLocally(audio: Uint8Array): Promise<string> {
  const win = await host();
  if (!win.rayaTranscribe) throw new Error('the local voice engine is not ready');
  const answer = await win.rayaTranscribe(audio, 'clip.wav', 'audio/wav');
  const text = (answer?.text ?? '').trim();
  if (!text) throw new Error('the local voice engine heard nothing');
  return text;
}

/** Drops the iframe, for a panel that is closing. */
export function closeLocalVoice(): void {
  frame?.remove();
  frame = null;
  ready = null;
}
