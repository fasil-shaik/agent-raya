# Agent Raya

A local AI agent that controls your own browser.

## What we are building
Raya runs on your computer and drives the Chrome you already use, with your logins, so sites see a normal user instead of a bot. You give it a goal, by typing or by voice, and it opens pages, clicks, types and reads, asking before anything risky.

## Why
- Existing browser agents burn tokens by sending whole pages to the model every step.
- Fresh bot browsers get blocked by login and bot checks.
- Most agents depend on MCP servers. Raya is a plain local harness: model, tools, loop.

## Core ideas
1. Own browser: a Chrome extension plus a small local server. No fresh bot profile.
2. Token saver: read each page once, index elements in a hash map by ID and by text, and send the model only the few matches.
3. Skills: reusable recipes such as "log in to X" or "fill my timesheet" that the model loads instead of working it out each time.
4. Voice: "Hey Raya" with local speech-to-text (Whisper).
5. Safety gate: asks before pay, send, delete or submit. Never handles payments by itself.
6. Local-first: works with local models (Ollama) or any API key. Runs and logs stay on your machine.

## How it works
goal -> model picks a tool -> harness runs it in the browser -> result goes back -> repeat until done.

## Base
Forked from the open source Nanobrowser (Apache 2.0) ideas and structure. Its license and credit are kept.

## Roadmap
- [ ] Day 1: plan, repo, README
- [ ] Fork and run Nanobrowser locally
- [ ] DSA element index
- [ ] Skills format and first skills
- [ ] Voice input
- [ ] Run log and replay

## Status
Private, early. Built step by step, daily.
