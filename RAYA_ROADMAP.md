# Agent Raya roadmap

## What Raya is

Agent Raya is a local AI browser agent. It runs as a Chrome extension, built on Nanobrowser (Apache 2.0, see UPSTREAM.md). It works with Ollama or any API key you bring, and it asks before it pays, sends, deletes or submits anything.

## Milestones

1. **Browser control works.** Build the extension, load it unpacked in Chrome, and run one simple task end to end (open a site, read a page, click a button). Fix whatever breaks.
2. **Element index to save tokens.** Build a compact index of the elements on a page, so the model sees only the relevant ones instead of the whole page. Fewer tokens per step, lower cost.
3. **Reusable skills.** Save a task once ("log in to X", "fill my timesheet") and replay it by name, with the same confirm-before-acting rules.
4. **Voice, fully local.** "Hey Raya" wake phrase, speech-to-text with local Whisper, and spoken replies with local text-to-speech (Kokoro-82M, Apache 2.0).

## Later

- Control beyond the browser, Jarvis style (long-term goal).
- Try a token-compression proxy such as Headroom once the basic agent works.
- Pick a license for Raya's own code.
