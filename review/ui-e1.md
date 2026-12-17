# Review ui-e1 — UI shell for stage-2 scenarios (double review)

- Spec: spec/ui-e1.md committed verbatim at dbd6662 (sha256 13c2c7a8e9099fdc151f8f98a1d02fcf803fd32ae078e0e1a279ee693af9861d)
- Base 11a87edd → final b0ad5eb (branch work/ui-e1): dbd6662 (spec verbatim) + b0ad5eb (implementation, 16 files, +3519/−11)
- Double review: two independent reviewers (DeepSeek Flash + GLM-5.3-Flash); both re-ran all gates in the worktree and read the full diff line-by-line.
- Verdict: **ACCEPT** (both; no conditions)

## Gates (re-run by both reviewers, all green)
- `npm run typecheck` — clean.
- `npm test` — Test Files 41 passed (41), Tests 522 passed (522); base 37 files / 507 tests + 4 new files / 15 new tests (loader 5, format 3, stage2Engine 3, shell 4).
- `npm run verify` — `verify: OK, all 5 steps passed (stateHash: e330a76c, 7f18f2ed)`.
- Golden 6/6; pins unchanged: stage2-live 8c8787ad, stage2-bots 5c308457/ba69e527, stage2 9ac6efb1, stage2-planet 81f9b6c8, stage2-techs 6731213f, stage2-licences 6749a0b9.
- `tests/layers.test.ts` 7/7 and `tests/purity.test.ts` 2/2 green, both byte-identical to base (sha256 2e13d40a8549d1df / 2d6aae76c563cc80).
- `npm run build` — green (dist js 154.76 kB, 55 modules, import.meta.glob bundled).
- devDeps only: happy-dom 21.0.4, @testing-library/preact 3.2.6 (pinned exact); runtime deps unchanged (preact 10.24.3).

## Diff scope
`git diff --name-only 11a87edd..b0ad5eb` = exactly the 16 allowed files: spec/ui-e1.md, DECISIONS.md (ADR 39), package.json, package-lock.json, vite.config.ts, NEW src/ui/{loader.ts, stage2Engine.ts, shell.tsx, stage2App.tsx, format.ts}, EDIT src/ui/{main.tsx, styles.css}, NEW tests/ui/{loader,format,stage2Engine,shell} tests. Protected-path diff = 0 bytes (src/core/*, src/prototype/*, src/sim/*, src/ui/{app.tsx,engine.ts}, data/*, scripts/*, .github/*, tests/* except tests/ui/*, MECHANICS.md, STATE.md). src/ui/vite-env.d.ts not needed (D1 optional; typecheck clean without it).

## Concept drift: none
- §4 speeds 0|1|10|100 + «шаг» (stage2Engine.ts:19-22, stage2App.tsx:14-19).
- §14.9 state only in core; UI receives immutable snapshots and sends commands; real time only in the UI adapter (rAF/accumulator; Stage2Snapshot read-only view; commands setSpeed/step/stop only).
- §14.3 single action entry — UI calls no applyAction; §14.2 determinism — core untouched, adapter proven hash-equivalent to runStage2 (T3: 50 steps, equal hash).
- §5 integer cents — format.ts is display-only string math; money stays integer everywhere.

## Mechanics drift: none
- MECHANICS.md 0-byte diff; no `balances.set` in src/ui (purity green, unedited); the only world drive is stepStage2 (the same drive runStage2 uses); balances read via ledger.accounts.has guard; postings via recentPostings(ledger, 200).

## Spec compliance (item → code, verified by both reviewers)
- D1 loader: import.meta.glob('/data/scenarios/*.json', eager), sorted, pure, no fetch; detection stage2 → prototype → unknown, mirrors src/sim/cli.ts (loader.ts:24,46-66,73-76).
- D2 adapter mirrors engine.ts loop: MAX_TICKS_PER_FRAME=600, MAX_ELAPSED_MS=250, speeds 0|1|10|100, step() = exactly 1 tick at any speed, snapshot built once per frame/step (stage2Engine.ts:201-203,283-345).
- D3 hard snapshot fields all present: tick, dateText (formatGameDate), hash (stage2StateHash), totalMoney, enterprises (name = account name ?? id, balance guarded, isBot = policies.has), markets, contracts, recentPostings(ledger, 200) with account names, planet, techs+slots+licences, geography, ownership, freight, shipPositions (stage2Engine.ts:165-185,213-215,292-357).
- D4 shell: selector (file/id/name/kind, seed default 42), stage2 → Stage2App, prototype → untouched createEngine + <App/>, unknown → RU error card; construction throws caught as error cards; engine disposed on change/unmount (shell.tsx:22-158).
- D5/D6/D7: header (name, seed, tick, dateText, 8-char hash prefix, totalMoney, speed buttons, «шаг») + tabs Сводка/Предприятия/Рынки/Договоры/Проводки/Планета и техи; planet tab hidden iff no planet AND no techs; postings newest-first ≤200 with reason/account dropdowns, «N из M», «Проводок пока нет» (stage2App.tsx:22-102,325-408).
- D8 formatMoney: 0 → «0,00 кр», 123456789 → «1 234 567,89 кр», −50 → «-0,50 кр», exact at MAX_SAFE_INTEGER (format.ts:9-16).
- D9 main.tsx renders <Shell/> only; D10 protected files zero-diff; D11 vitest setup (include *.test.{ts,tsx}, environmentMatchGlobs tests/ui/** → happy-dom, devDeps pinned); D12 ADR 39 in DECISIONS.md.
- T1–T4 all implemented and green.

## Stale-spec deviations — judged non-drift (both reviewers)
- Spec counts «15 scenarios / 13 stage2» and «36 test files / 492 tests» were stale pre-licences numbers; the real base has 16 scenario files (14 stage2) and 37 files / 507 tests. The coder asserted the real matrix (tests/ui/loader.test.ts) and ADR 39 records both numbers. Intent (detection over the real set) implemented; no invariant touched.
- Screen-mapping choices (delegated by D6, all read-only, no world mutation): market rows = price/basePrice/floor/cap + current-tick buy/sell order counts and quantities (core Market carries no stock/capacity fields); planet = received + per-good bidStart/risePerUnit; enterprise name = ledger account name ?? id; isBot = world.policies.has(id); island shown iff geography. Accepted.

## Safety
- No applyAction calls; no balances.set; no fetch/XHR/WebSocket/localStorage in new files; no new runtime deps; scenarios bundled at build time (import.meta.glob eager).

## Non-blocking notes (backlog for ui-e2+, not drift)
- getSnapshot() rebuilds the full snapshot per call — perf only for external pollers; subscribe callers unaffected.
- Lenient seed parse: «42abc» → 42 (Number.parseInt + isFinite); unreachable via the number input.
- Postings account filter matches from OR to side; filter options derive from the 200-record window.
- Latin «x» in speed captions; TS narrowing workaround at stage2Engine.ts:307; long buildSnapshot signature line.

## Verdict
ACCEPT — merge work/ui-e1 into main (--no-ff). No conditions.
