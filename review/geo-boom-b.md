# Drift review B — spec geo-boom (GEO-15 frontier boom/bust validation), branch work/geo-boom

Base 5953fdf → final 5679dc70. Diff touches exactly the 5 allowed files: data/scenarios/stage2-boom.json (NEW), tests/boom-liveness.test.ts (NEW), MECHANICS.md, DECISIONS.md, spec/geo-boom.md (committed verbatim at eb56c8f; 0 diff between eb56c8f and final).

1. Spec fidelity — OK. Scenario matches spec exactly: single island `fringe` kind `frontier`, no routes; ore basePrice 1000 / adjustRateBp 200 / floor 500 / cap 2000; treasury + fringe:acc-extractor-1/2/3 (production ore 10/tick, storage 300, sellAbove 0, reserve 0, balance 0) + fringe:acc-buyer (storage 3000, buyUpTo 2000, balance 10,000,000); deposit {fringe, ore, initialYield 30, floorYield 3, decayStepUnits 50}; no contracts/sinks/sources/ownership/shareMarket. Test has exactly 3 tests (bars G1–G6 + buyer stock 2000; seed 43 hash differs; determinism) with pinned hashes 6a6dab5c / 209307ea.
2. Zero engine change — OK. No file under src/ created/modified/deleted.
3. Protected paths — OK. git diff vs base empty for src/core/ledger.ts, .github/workflows/*, data/rules/*, tests/golden.test.ts, scripts/verify.mjs.
4. Bars — OK, asserted with spec thresholds: G1 peak ≥1900 (and ≤2000), G2 final ===500, G3 stranded ≥600, G4 cumulative(1000)===cumulative(500), G5 yield ===floorYield <initialYield, G6 each balance ≥100,000 AND balance(1000)===balance(500), buyer stock ===2000. Re-ran tests/boom-liveness.test.ts read-only: 3/3 pass.
5. No unrequested mechanics — OK. No new posting reasons, canonical keys, scenario or test changes, no new src/core module.
6. Docs — OK. MECHANICS "## Frontier boom/bust (GEO-15)" directly after "## Deposits and extraction (GEO-11)" (lines 242→294); states emergent (no separate mechanism), prices bounded [floor, cap], stranded = pre-transit observable, in-transit leg deferred to GEO-18, FIN-10 outcome-level only, cites stage2-boom + tests/boom-liveness.test.ts. DECISIONS.md ADR 31 covers D1–D6 verbatim in intent.
7. Concept alignment — OK. The scenario+test actually demonstrate the cycle: rush = 3 extractors sharing one deposit allowance; bust = buyer saturation at buyUpTo 2000 (demand 0, supply continues); stranded = 3×300 full storage, stalled deposit cumulative (2900 at t=500 and t=1000), plateaued balances; price collapse to floor 500 with peak at cap 2000.

Reported deviations assessed: (1) treasury account on island `fringe` — the only island in the scenario, sinks off; placement is forced by the schema and does not change intent — non-blocking. (2) ~69 ticks to floor vs spec's "~36" estimate — the spec text is an estimate ("~"), the bar is final price === 500, which holds — non-blocking.

Non-blocking notes (not drift): none beyond the two deviations above; no bugs or style issues observed in the new files.

verdict: ACCEPT
concept drift: none
mechanics drift: none
