// The Rust core, loaded into the extension as WebAssembly.
//
// The door is one function taking JSON and returning JSON: the guard decision for one call. That keeps the boundary
// small enough to read, and it means no generated glue is needed. When the module cannot be loaded the TypeScript rule
// decides instead, so a broken or missing file can never stop a run.

/** What the Rust side needs to make the decision, and what it answers with. */
export interface GuardRequest {
  state: unknown;
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  isError: boolean;
}

export interface GuardAnswer {
  state: unknown;
  verdict: { nudge?: string; stop?: string; guard?: 'errors' | 'no_effect' };
}

interface CoreExports {
  memory: WebAssembly.Memory;
  raya_outline(ptr: number, len: number): bigint;
  raya_perceive(ptr: number, len: number): bigint;
  raya_alloc(len: number): number;
  raya_free(ptr: number, len: number): void;
  raya_guard_record(ptr: number, len: number): bigint;
}

/** The module, once loaded. */
export interface Core {
  guardRecord(request: GuardRequest): GuardAnswer | null;
  /** The page outline for one captured frame, as the crate's own tree. */
  outline(request: unknown): { lines: number; chars: number } | null;
  /** Tree, refs, lines and budget in one crossing: the perception pass for one frame. */
  perceive(frame: unknown, budget: number): { text: string; lines: number; cutLines: number; cutRefs: number } | null;
  /** The same call when the frame is already JSON text, as it arrives from the browser: no stringify on this side. */
  perceiveText(frameJson: string, budget: number): { text: string; lines: number; cutLines: number; cutRefs: number } | null;
}

/** Wraps instantiated exports; kept separate from loading so a test can hand in a module it built itself. */
export function makeCore(exports: CoreExports): Core {
  const text = new TextDecoder();
  /** One JSON string in, one JSON string out, through the module's own memory. */
  const call = (fn: (ptr: number, len: number) => bigint, request: unknown): unknown => {
    const bytes = new TextEncoder().encode(typeof request === 'string' ? request : JSON.stringify(request));
    const input = exports.raya_alloc(bytes.length);
    if (!input) return null;
    new Uint8Array(exports.memory.buffer, input, bytes.length).set(bytes);
    const packed = BigInt(fn(input, bytes.length));
    const ptr = Number(packed >> 32n);
    const len = Number(packed & 0xffffffffn);
    const answer = text.decode(new Uint8Array(exports.memory.buffer, ptr, len));
    exports.raya_free(ptr, len);
    const parsed = JSON.parse(answer) as { error?: string };
    return parsed.error ? null : parsed;
  };
  return {
    perceiveText(frameJson, budget) {
      // Concatenated, not parsed and re-stringified: the frame is already JSON text.
      return call(exports.raya_perceive, `{"frame":${frameJson},"budget":${budget}}`) as {
        text: string;
        lines: number;
        cutLines: number;
        cutRefs: number;
      } | null;
    },
    perceive(frame, budget) {
      return call(exports.raya_perceive, { frame, budget }) as {
        text: string;
        lines: number;
        cutLines: number;
        cutRefs: number;
      } | null;
    },
    outline(request) {
      return call(exports.raya_outline, request) as { lines: number; chars: number } | null;
    },
    guardRecord(request) {
      const bytes = new TextEncoder().encode(JSON.stringify(request));
      const input = exports.raya_alloc(bytes.length);
      if (!input) return null;
      new Uint8Array(exports.memory.buffer, input, bytes.length).set(bytes);
      const packed = BigInt(exports.raya_guard_record(input, bytes.length));
      const ptr = Number(packed >> 32n);
      const len = Number(packed & 0xffffffffn);
      const answer = text.decode(new Uint8Array(exports.memory.buffer, ptr, len));
      exports.raya_free(ptr, len);
      const parsed = JSON.parse(answer) as GuardAnswer & { error?: string };
      if (parsed.error) return null;
      return { state: parsed.state, verdict: parsed.verdict ?? {} };
    },
  };
}

let loading: Promise<Core | null> | null = null;

/** Loads the module from the extension's own files. Null when it is missing or fails, which is not an error. */
export function loadCore(): Promise<Core | null> {
  loading ??= (async () => {
    try {
      const url = chrome.runtime.getURL('/raya-core.wasm');
      const response = await fetch(url);
      if (!response.ok) return null;
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
      const core = makeCore(instance.exports as unknown as CoreExports);
      // A marker the harness can read: it says the core, not the TypeScript rule, answered.
      void chrome.storage.local.set({ 'raya.core.last': 'rust' });
      return core;
    } catch {
      return null;
    }
  })();
  return loading;
}
