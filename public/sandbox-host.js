// The host side of the local voice engine: audio in, text out. Kept as a page so it can be tested on its own.
const frame = document.getElementById('engine');
let nextId = 1;
const waiting = new Map();
window.addEventListener('message', event => {
  const msg = event.data || {};
  if (msg.type === 'raya-transcript') waiting.get(msg.id)?.resolve({ text: msg.text, ms: msg.ms });
  if (msg.type === 'raya-error') waiting.get(msg.id)?.reject(new Error(msg.message));
});
/** Sends a clip to the engine and resolves with its text. */
function transcribe(bytes, name = 'clip.wav', mime = 'audio/wav') {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    frame.contentWindow.postMessage({ type: 'raya-transcribe', id, bytes, name, mime }, '*');
    setTimeout(() => { if (waiting.has(id)) { waiting.delete(id); reject(new Error('the local engine did not answer')); } }, 120000);
  });
}
window.rayaTranscribe = transcribe;
