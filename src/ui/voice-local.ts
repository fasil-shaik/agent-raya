// Speech on this device: Chrome's own recognizer, told to work locally (`processLocally`), so voice input needs no
// provider, no key and no network once the language pack is on the machine. Chrome keeps the pack, not the extension;
// the first use may download it. Nothing is recorded by us and no audio leaves the browser.
//
// This is not Whisper: it is the speech model Chrome ships. The wrapper is deliberately small, so a Whisper build can
// sit behind the same two functions later.

/** What the device can do for a language. */
export type LocalSpeechState = 'ready' | 'downloadable' | 'unavailable' | 'unsupported';

/** The parts of the SpeechRecognition API used here, so tests can hand in a fake. */
export interface SpeechLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
}
export interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}
interface SpeechCtor {
  new (): SpeechLike;
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
  install?: (options: { langs: string[] }) => Promise<boolean>;
}
type Scope = { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };

/** The recognizer this browser has, or null. */
export function speechCtor(scope: unknown = globalThis): SpeechCtor | null {
  const s = scope as Scope;
  return s?.SpeechRecognition ?? s?.webkitSpeechRecognition ?? null;
}

/**
 * Whether the device can recognize this language locally. `downloadable` means Chrome can fetch the language pack;
 * `unsupported` means this browser has no local mode at all.
 */
export async function localSpeechState(lang = 'en-US', scope: unknown = globalThis): Promise<LocalSpeechState> {
  const ctor = speechCtor(scope);
  if (!ctor) return 'unsupported';
  if (typeof ctor.available !== 'function') return 'unsupported';
  try {
    const answer = await ctor.available({ langs: [lang], processLocally: true });
    if (answer === 'available') return 'ready';
    if (answer === 'downloadable') return 'downloadable';
    return 'unavailable';
  } catch {
    return 'unsupported';
  }
}

/** Downloads the language pack, so the next recognition runs offline. */
export async function installLocalPack(lang = 'en-US', scope: unknown = globalThis): Promise<boolean> {
  const ctor = speechCtor(scope);
  if (!ctor || typeof ctor.install !== 'function') return false;
  try {
    return (await ctor.install({ langs: [lang] })) === true;
  } catch {
    return false;
  }
}

export interface LocalSpeechOptions {
  lang?: string;
  /** Every result, including the interim ones: the input shows what is being heard as it arrives. */
  onText: (text: string, final: boolean) => void;
  onEnd: () => void;
  onError: (error: string) => void;
  scope?: unknown;
}

export interface LocalSpeech {
  stop(): void;
}

/**
 * Starts listening on this device. Results arrive as they are recognized; `onEnd` runs once, when listening stops for
 * any reason, so the caller can go back to idle. Throws when the browser has no local recognizer.
 */
export function startLocalSpeech(options: LocalSpeechOptions): LocalSpeech {
  const ctor = speechCtor(options.scope);
  if (!ctor) throw new Error('this browser has no speech recognition');
  const recognition = new ctor();
  recognition.lang = options.lang ?? 'en-US';
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.processLocally = true;
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    options.onEnd();
  };
  recognition.onresult = event => {
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result[0]?.transcript ?? '';
      if (text) options.onText(text, result.isFinal);
    }
  };
  recognition.onerror = event => {
    // `no-speech` and `aborted` are ordinary endings, not failures.
    const code = event.error ?? 'error';
    if (code !== 'no-speech' && code !== 'aborted') options.onError(code);
  };
  recognition.onend = end;
  recognition.start();
  return {
    stop() {
      try {
        recognition.stop();
      } catch {
        end();
      }
    },
  };
}
