// Speech on this device, with a fake recognizer: what the device says it can do, the language pack download, and the
// results a listening session reports.
import { describe, expect, it, vi } from 'vitest';
import { installLocalPack, localSpeechState, speechCtor, startLocalSpeech } from '../voice-local';
import type { SpeechLike, SpeechResultEvent } from '../voice-local';

/** A recognizer that records what was asked of it and can report results on demand. */
class FakeSpeech implements SpeechLike {
  lang = '';
  continuous = false;
  interimResults = false;
  processLocally?: boolean;
  maxAlternatives = 0;
  started = 0;
  stopped = 0;
  onresult: ((event: SpeechResultEvent) => void) | null = null;
  onerror: ((event: { error?: string }) => void) | null = null;
  onend: (() => void) | null = null;
  static last: FakeSpeech | null = null;
  static available = vi.fn(async () => 'available');
  static install = vi.fn(async () => true);
  constructor() {
    FakeSpeech.last = this;
  }
  static availableImpl: (() => Promise<string>) | null = null;
  start() {
    this.started++;
  }
  stop() {
    this.stopped++;
    this.onend?.();
  }
  abort() {
    this.stopped++;
  }
  say(...parts: Array<[string, boolean]>) {
    const results = parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal }));
    this.onresult?.({ resultIndex: 0, results });
  }
}

const scope = (available = 'available', install = true) => {
  FakeSpeech.availableImpl = null;
  FakeSpeech.available = vi.fn(async () => available);
  FakeSpeech.install = vi.fn(async () => install);
  return { webkitSpeechRecognition: FakeSpeech };
};

describe('speech on this device', () => {
  it('reports what the device can do for the language', async () => {
    expect(await localSpeechState('en-US', scope('available'))).toBe('ready');
    expect(await localSpeechState('en-US', scope('downloadable'))).toBe('downloadable');
    expect(await localSpeechState('en-US', scope('unavailable'))).toBe('unavailable');
    expect(await localSpeechState('en-US', {})).toBe('unsupported');
    const throws = { SpeechRecognition: class extends FakeSpeech {} };
    (throws.SpeechRecognition as unknown as { available: () => Promise<string> }).available = async () => {
      throw new Error('no');
    };
    expect(await localSpeechState('en-US', throws)).toBe('unsupported');
  });

  it('installs the language pack, and says so when it cannot', async () => {
    expect(await installLocalPack('en-US', scope('downloadable', true))).toBe(true);
    expect(await installLocalPack('en-US', scope('downloadable', false))).toBe(false);
    expect(await installLocalPack('en-US', {})).toBe(false);
  });

  it('listens locally, sends every result, and ends once', () => {
    const onText = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();
    const speech = startLocalSpeech({ onText, onEnd, onError, scope: scope() });
    const fake = FakeSpeech.last!;
    expect(fake.started).toBe(1);
    expect(fake.processLocally).toBe(true);
    expect(fake.continuous).toBe(true);
    fake.say(['open the ', false], ['open the list', true]);
    expect(onText.mock.calls).toEqual([
      ['open the ', false],
      ['open the list', true],
    ]);
    speech.stop();
    speech.stop();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('an ordinary ending is not an error, and a real one is', () => {
    const onError = vi.fn();
    const onEnd = vi.fn();
    startLocalSpeech({ onText: () => undefined, onEnd, onError, scope: scope() });
    const fake = FakeSpeech.last!;
    fake.onerror?.({ error: 'no-speech' });
    expect(onError).not.toHaveBeenCalled();
    fake.onerror?.({ error: 'language-not-supported' });
    expect(onError).toHaveBeenCalledWith('language-not-supported');
  });

  it('has no recognizer to offer when the browser has none', () => {
    expect(speechCtor({})).toBeNull();
    expect(() => startLocalSpeech({ onText: () => undefined, onEnd: () => undefined, onError: () => undefined, scope: {} })).toThrow();
  });
});
