# Submission checklist — deadline 04:59 UTC

## 180-character overview (paste-ready, 175 chars)

Civic evidence ledger joining Chicago's contract register to its payment record: 42-46% of payment dollars since 2022 carry no contract. For journalists, watchdogs, residents.

## Builder + track info (form fields)

- Track: **Indie** · Model category: **Open + closed** (as registered)
- Coding agents: Devin (pipeline + frontend) and Claude Code routed through Fireworks Nexus (`pipeline/check.py`); disclose both — README already does
- Models used in-product: `auto` routed to `deepseek-v4p1-flash-1214-ultrafast` / `glm-5p3-flash` (open weights)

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
