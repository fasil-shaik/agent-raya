# Preemptive starts

`vendor/` is EcoGPT's Preemptive Prompter, version 0.1.0, copied unchanged from
`https://huggingface.co/ecogpt/preemptive-prompter` (tarball `preemptive-prompter-0.1.0.tgz`).

## Licence

The code and the weights are **free for noncommercial use only**. Commercial use needs written permission from EcoGPT
(team@ecogpt.com). Raya is a personal project, so it qualifies; if that ever changes, this dependency has to go or be
licensed. `vendor/LICENSE` and `vendor/NOTICE` carry the terms and the upstream attributions (WildChat-1M/4.8M by Ai2,
ODC-By 1.0) and must stay with the code.

The model weights are not in this repo. The runtime fetches `params.json` (2.95 MB) from Hugging Face on first use,
checks it against the SHA-256 in `vendor/src/weights.js`, and keeps it in the browser's cache.

## What it does here

`score.ts` scores the command box's draft as it is typed, on this device. Nothing about the draft leaves the machine:
the only network request is the weights download. When the score crosses 0.5 the panel asks the worker for an early
start; the worker asks the model with that draft and holds the reply in memory. If the user sends exactly that text, the
run shows the held reply as its first answer instead of calling the model again; any edit, or the switch going off,
drops it. Nothing is written or shown before Send.

Off unless the switch in Settings is on (`nb.preempt` in `chrome.storage.local`).

Known limits: a reused reply was made without the run's `<browser-state>` header or the first turn's page outline, so it
suits a question typed into the box more than a request that depends on the page; a reply that wanted a tool is never
reused. The score is not a calibrated probability of sending: it is only a reason to start work that can be undone.
