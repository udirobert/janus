# Submission checklist — deadline 04:59 UTC

## 180-character overview (paste-ready, 175 chars)

Civic evidence ledger joining Chicago's contract register to its payment record: 41-46% of payment dollars since 2022 carry no contract. For journalists, watchdogs, residents.

## Builder + track info (form fields)

- Track: **Indie** · Model category: **Open + closed** (as registered)
- Coding agents: Devin (pipeline + frontend) and Claude Code routed through Fireworks Nexus (`pipeline/check.py`); disclose both — README already does
- Models used in-product: `auto` routed to `deepseek-v4p1-flash-1214-ultrafast` / `glm-5p3-flash` (open weights)

## Nexus usage note (paste-ready for "how Nexus was used for a specific task")

Two specific tasks. (1) The verification harness: pipeline/check.py — the script that independently re-verifies every published figure — was written in-window by Claude Code routed through Fireworks Nexus (nexus claude), invoked non-interactively against the repo; it passed all six checks on its first run. (2) The in-product advisory layer: pipeline/advisory.py sends already-computed deterministic aggregates to Nexus (model auto, x-nexus-providers fireworks) and stores short plain-language readings for the overview and the top 30 vendors — 58 calls, served by deepseek-v4p1-flash-1214-ultrafast and glm-5p3-flash, with per-call token/cost receipts committed at data/advisory_receipts.json. The model interprets published numbers; it never measures anything, and every advisory passage is labeled as model-generated in the UI.

## User actions, in order

1. **Usage screenshots** (private submission materials): Fireworks dashboard → Analytics → Usage + Savings. The advisory generation (31 calls, deepseek-v4p1-flash-1214-ultrafast) should be visible ~now; receipts also in `data/advisory_receipts.json`.
2. **Record video** using DEMO.md — target 4 min. Upload (YouTube unlisted / etc.).
3. **HackerSquad submission form**: repo https://github.com/udirobert/janus · live site https://udirobert.github.io/janus/ · video link · overview text above.
4. **Cleanup**: delete the mistaken https://github.com/sneldao/janus repo — needs `gh auth refresh -h github.com -s delete_repo` (interactive) or the web UI: repo → Settings → Danger Zone → Delete. Takes 30 seconds in browser.

## Agent-side verification state

- [x] Pipeline reproducible: pull.py + build.py, zero-dep Python
- [x] Repo public: udirobert/janus
- [x] Pages enabled on /docs
- [x] Browser smoke test of live site — all views render, zero console errors
- [ ] Video recorded (user)
- [ ] Submitted (user)
