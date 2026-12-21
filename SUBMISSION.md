# Submission checklist — deadline 04:59 UTC

## 180-character overview (paste-ready)

Janus joins Chicago's contract register to its payment record: 48% of payment transactions — $21.8B — carry no contract at all. Both faces of public money, one evidence ledger.

(count: 180 chars exactly — verify before paste)

## User actions, in order

1. **Usage screenshots** (private submission materials): Fireworks dashboard → Analytics → Usage + Savings. The advisory generation (31 calls, deepseek-v4p1-flash-1214-ultrafast) should be visible ~now; receipts also in `data/advisory_receipts.json`.
2. **Record video** using DEMO.md — target 4 min. Upload (YouTube unlisted / etc.).
3. **HackerSquad submission form**: repo https://github.com/udirobert/janus · live site https://udirobert.github.io/janus/ · video link · overview text above.
4. **Cleanup**: delete the mistaken https://github.com/sneldao/janus repo — needs `gh auth refresh -h github.com -s delete_repo` (interactive) or the web UI: repo → Settings → Danger Zone → Delete. Takes 30 seconds in browser.

## Agent-side verification state

- [x] Pipeline reproducible: pull.py + build.py, zero-dep Python
- [x] Repo public: udirobert/janus
- [x] Pages enabled on /docs
- [ ] Browser smoke test of live site (in progress)
- [ ] Video recorded (user)
- [ ] Submitted (user)
