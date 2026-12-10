// Crew prototype (OFF by default). The two model calls the crew makes: the Captain writes the plan, and a worker does
// one task with only its role's tools. A worker is a short loop of its own, not the full agent loop: it has no guards,
// no debt ledger and no steering, because its task is one or two steps and the Lookout checks the result before
// anything that needs it is released. Every tool call still goes through the session, so the write policy, blocked
// sites and hand-over rules apply exactly as they do for a single agent.
import { cutText } from '@src/browser-control';
import { allTools, toolsForRun } from '@src/agent/tools';
import type { ResolvedModel } from '@src/agent/run';
import { requestOutputLimit, streamTurn } from '@src/llm';
import type { ModelMessage } from '@src/llm';
import type { WorkerResult } from './bosun';
import { sliceFor, type CrewMemory, type Task } from './memory';
import { parseTasks, ROLE_PROMPTS, ROLE_TOOLS } from './roles';

/** One tool result's text cap: a worker needs the facts, not a whole page. */
export const WORKER_RESULT_CAP = 4_000;

/** What a worker reaches the browser through: the session's own call, so every policy below it still applies. */
export interface WorkerPorts {
  model: ResolvedModel;
  call: (tool: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<{ ok: boolean; text: string }>;
}

/** The tools a role does not have: everything outside its list. `snapshot` and `done` stay for every role. */
export function offFor(role: Task['worker']): string[] {
  // The generalist of one-worker mode has every tool, so nothing is switched off for it.
  if (role === 'worker') return [];
  const allowed = new Set<string>(ROLE_TOOLS[role]);
  return allTools()
    .map(t => t.name)
    .filter(name => !allowed.has(name));
}

/**
 * Runs one task with its role's tools and its slice of memory. Ends on `done`, on a plain answer, on an error, or when
 * the task's steps are used up. `ok` is false when the model gave up, failed, or never finished.
 */
export async function runWorker(
  task: Task,
  memory: CrewMemory,
  ports: WorkerPorts,
  signal: AbortSignal,
): Promise<WorkerResult> {
  const { model } = ports;
  const slice = sliceFor(memory, task.worker);
  const tools = toolsForRun({ vision: model.profile.vision, disabled: offFor(task.worker) });
  const toolDefs = Object.fromEntries(tools.map(t => [t.name, { description: t.description, parameters: t.parameters }]));
  const messages: ModelMessage[] = [
    {
      role: 'user',
      content: JSON.stringify({
        task: task.goal,
        page: slice.page.url,
        facts: slice.facts,
        ...(slice.lastError ? { lastError: slice.lastError } : {}),
      }),
    },
  ];
  let steps = 0;
  let tokens = 0;
  let text = '';
  // A step repeated word for word made no progress: told once, then the task ends instead of burning its steps.
  const seen = new Map<string, number>();
  let repeated = 0;
  while (steps < task.maxSteps) {
    if (signal.aborted) return { ok: false, result: text.slice(0, 500), steps, tokens, error: 'stopped' };
    // The last step is the report: only `done` is offered, so a task that ran out of room still ends with an answer
    // instead of a silent stop (the same idea as the main loop's salvage call).
    const last = steps === task.maxSteps - 1;
    if (last) messages.push({ role: 'user', content: 'You are out of steps. Finish now with done and an honest summary of what you found or what stopped you.' });
    const reply = await streamTurn({
      chat: model.chat,
      system: ROLE_PROMPTS[task.worker],
      messages,
      tools: last ? { done: toolDefs.done } : toolDefs,
      maxOutputTokens: requestOutputLimit(model.profile),
      reasoning: model.reasoning,
      signal,
    });
    steps++;
    if (reply.usage) tokens += reply.usage.input + reply.usage.output;
    if (reply.error) return { ok: false, result: text.slice(0, 500), steps, tokens, error: reply.error.message };
    if (reply.text) text = reply.text;
    if (!reply.toolCalls.length) return { ok: true, result: text.slice(0, 500), steps, tokens };
    // `done` in the batch ends the task: nothing else in that batch runs after it.
    const finished = reply.toolCalls.find(c => c.toolName === 'done');
    if (finished) {
      const input = (finished.input ?? {}) as { outcome?: string; summary?: string };
      const summary = String(input.summary ?? '').slice(0, 500);
      return { ok: input.outcome !== 'failed' && summary.length > 0, result: summary, steps, tokens };
    }
    const said: unknown[] = [];
    if (reply.text) said.push({ type: 'text', text: reply.text });
    for (const c of reply.toolCalls)
      said.push({ type: 'tool-call', toolCallId: c.toolCallId, toolName: c.toolName, input: c.input ?? {} });
    messages.push({ role: 'assistant', content: said as never });
    const results: unknown[] = [];
    for (const c of reply.toolCalls) {
      const signature = `${c.toolName}:${JSON.stringify(c.input ?? {})}`;
      const times = (seen.get(signature) ?? 0) + 1;
      seen.set(signature, times);
      if (times > 2) {
        repeated++;
        results.push({
          type: 'tool-result',
          toolCallId: c.toolCallId,
          toolName: c.toolName,
          output: {
            type: 'error-text',
            value: 'you already did this exact step twice and it did not work. Do something different, or finish with done and say what stopped you.',
          },
        });
        continue;
      }
      if (c.invalid) {
        results.push({
          type: 'tool-result',
          toolCallId: c.toolCallId,
          toolName: c.toolName,
          output: { type: 'error-text', value: c.invalid },
        });
        continue;
      }
      const out = await ports.call(c.toolName, (c.input ?? {}) as Record<string, unknown>, signal);
      results.push({
        type: 'tool-result',
        toolCallId: c.toolCallId,
        toolName: c.toolName,
        output: out.ok
          ? { type: 'text', value: cutText(out.text, WORKER_RESULT_CAP, '… the result was cut; ask for less.') }
          : { type: 'error-text', value: cutText(out.text || 'the step failed', WORKER_RESULT_CAP, '… cut.') },
      });
    }
    messages.push({ role: 'tool', content: results as never });
    if (repeated >= 2) {
      return { ok: false, result: text.slice(0, 500), steps, tokens, error: 'the worker kept repeating the same step' };
    }
  }
  return { ok: false, result: text.slice(0, 500), steps, tokens, error: 'the worker used all its steps' };
}

export interface Plan {
  tasks: Task[];
  tokens: number;
}

/**
 * The Captain: one call with no browser tools, its reply parsed into tasks. Asked twice at most, since a malformed
 * reply is the only thing a second ask can fix. Null means the crew cannot plan this, and the caller runs it the
 * ordinary way.
 */
export async function captainPlan(
  goal: string,
  memory: CrewMemory | null,
  ports: Pick<WorkerPorts, 'model'>,
  signal: AbortSignal,
  problem?: string,
): Promise<Plan | null> {
  const { model } = ports;
  const content = JSON.stringify({
    goal,
    page: memory?.page.url ?? '',
    facts: memory?.facts ?? {},
    ...(problem ? { problem } : {}),
  });
  let tokens = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) return null;
    const reply = await streamTurn({
      chat: model.chat,
      system: ROLE_PROMPTS.captain,
      messages: [{ role: 'user', content }],
      maxOutputTokens: requestOutputLimit(model.profile),
      reasoning: model.reasoning,
      signal,
    });
    if (reply.usage) tokens += reply.usage.input + reply.usage.output;
    if (reply.error) return null;
    const tasks = parseTasks(reply.text);
    if (tasks) return { tasks, tokens };
  }
  return null;
}
