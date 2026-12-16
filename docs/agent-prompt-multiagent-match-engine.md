# Task: build the multi-agent match engine for PeakKick Replay Studio

You are working in an existing React + Vite app (`peakkick-replay-studio`). This prompt **extends** `docs/agent-prompt-match-engine.md`. Read that file first. Where the two disagree, this file wins. The plan was already approved, so do not ask for plan approval again. Work through the phases below.

## Working rules

- Work **phase by phase** (0 to 6). After each phase run `npm run build` and every check named in that phase, then write the phase report (format at the end).
- Continue to the next phase automatically **only if** the build and all required checks pass. Stop and report if anything fails, if a check needs a deliberate change to its assertions you cannot justify, or if a decision is needed.
- Do not read, print or modify `.env`. Do not add dependencies without asking. Keep paths cross-platform. The user is on Windows and uses VS Code, so no hardcoded `C:\...` paths in new code.
- Never delete code until its replacement works and you have grepped every import of it.
- Existing `scripts/check-*.mjs` files encode current rules. If an assertion must change because the rules changed, change it deliberately and list it in the phase report with the reason. Never weaken an assertion just to make it pass.
- Same input plus same seed must give the same output everywhere (simulation, turnover draws, rule director).
- **The LLM never writes coordinates.** Only deterministic code places players and the ball.

## Facts about the current code (verify each before acting)

These came from reading the repo. Confirm them with grep before relying on them.

1. **Hidden time limits.** Search for `29.5`, `29.2`, `29.4`, `58.8`, `58`, `32`, `31`, `30` (half-2 start in `ai/lineups.js`), `> 60`, `Math.min(60`, `maxSeconds`, `MAX_SECONDS`, `+ 60` in `App.setTime`, and `512`. Known places:
   - `ai/directorPipeline.js`: `mapTime` (29.5 / 32 / 26) and the quiet-moment end times 30 / 58.
   - `ai/keyframeWriter.js`: `31`, `32`, `26`.
   - `ai/validate.js`: rejects `frame.t > 60`.
   - `ai/repair.js`: clamps `t` to 60.
   - `ai/context.js`: `timeBudget.maximumSeconds: 60`.
   - `App.jsx`: last-keyframe move cap.
   - The `1.2` tail is repeated in `App`, `Board`, `engine`, `sound`, `visualEffects` and `simulationAudit`. Centralise it as `matchRules.tailSeconds`.
2. **Behaviour constants outside the rules file.** `behaviorConfig.js` duplicates `matchRules.zones` and `maxSpeed`. `movementEngine.js` has `LIMITS`. `validate.js` and `repair.js` hardcode speeds 5 and 8. `presetUtils.js` and `motion.js` both export `MAX_PLAYER_SPEED`. `engine.draw` hardcodes celebration geometry. Move all of it into `src/rules/matchRules.js` and delete the duplicates.
3. **Things that still move players after the engine** (violates the one-direction architecture):
   - `setTeamFormation` / `enforceProjectFormations`
   - `ensureIdleKeyframes` and `ensureFormationResetKeyframes`
   - `applySpecialMoves`
   - preset zone projection in `presets.js` (`builder`)
   - the celebration movement in `engine.draw` / `celebrationPosition`
   
   Keep what is worth keeping by moving it **into** the player engine. Remove the rest.
4. **Event formats are mixed.** The shell importer emits `{team, player, assister, swaps:[{k,o,i}]}`. The legacy `buildMatch` path emits `{k, i, scorer, assist}`. `scripts/scenario-2-2.mjs` uses `{side, i, type}`. `events.js` partly reads both. Define one canonical shape and a `normalizeEvent(s)` function in `src/events.js`:
   `{ id, kind: 'goal'|'card'|'sub', m, h, team, player, scorer, assister, ownGoal, penalty, missed, red, outcome, swaps, score, text }`.
   Run it on load, on import and in migration. Update the scenario script.
5. **Context gaps.** `ai/context.js` `immutableEvent` drops `penalty`, `ownGoal` and `missed`. `buildDirectorMoments` marks every scored goal as `'event'` and requires three passes before the shot, which is wrong for penalties. Narration `params` exist in `buildDirectorContext` but not in `immutableEvent`.
6. **No turnover logic.**
   - `validateMomentScript` rejects any action not made by `script.side`, except `save`.
   - `keyframeWriter` never flips `script.side`.
   - `movementEngine.candidateFollowers` only makes defenders follow. There is no reach check, no repossession, and `state.mode` and `assignedTo` are never reset when `hold` changes team.
7. **Goal camera.** Only the final goal frame uses `fieldForAttacker`. All build-up frames in `keyframeWriter` use `field:'full'`. Presets are never used by `writeDirectorKeyframes`, and the director schema has no preset choice.
8. **Doc "known bugs".** Several look partly fixed already (`validate.js` camera halves, ball flight in `motion.js`, `factsFrames` no longer exists). Do not assume. For each, write a failing test first. If it already passes, record "already fixed" and move on.
9. **Dead or duplicated paths.** The legacy non-shell branch of `importer.buildMatch` (`replayBudget`, `idleTo`, `emitChain`, `go`, `halfTime`, the goal build-up and so on) is exercised by `check-importer`, `check-lineups` and `check-sim`. Decide per test whether the test moves to the shell path or the legacy branch stays. Do not delete it blindly.
10. **Checks that need a browser.** `check-render` and `case-study` need Playwright and Chromium. `check-render` has hardcoded Windows browser paths, so switch it to `PEAKKICK_BROWSER_PATH` like `case-study`. If Chromium is unavailable, say so in the report and mark those checks "not run". Never mark them passed.

## Target architecture

```
Match data (PitchAPI + narration, normalized events)
   -> Agents: Director/Supervisor + Workers (action scripts only)
   -> Timeline engine (orders moments, uses presets as set-piece templates)
   -> Player engine (the ONLY thing that moves players and ball)
   -> Enforcer (deterministic repair of rule breaks)
   -> Keyframe writer
   -> Playback (interpolates only)
```

### One rules file: `src/rules/matchRules.js`

Keep what exists. Add these sections, each with a comment explaining its effect, and extend `validateMatchRules` to check them with clear error messages:

```js
rulesVersion: 1,                       // bump when behaviour changes; invalidates the learning cache
tailSeconds: 1.2,
ai: {                                  // DEFAULTS. The sidebar overrides them per project in D.meta.ai
  model: 'gpt-4.1-mini',               // used for every agent
  maxCalls: 12,   range: [1, 60],      // hard cap on LLM calls per generation
  maxRevisionRounds: 2, range: [0, 5], // supervisor -> worker correction rounds
  maxTotalTokens: 60000, range: [5000, 400000],
  batchSize: 8,                        // moments per planning call
  llmMomentTypes: ['event', 'penalty', 'card:red', 'narrated'],
                                       // everything else is planned by the rule director (no call)
  temperature: 0.4
},
turnover: {
  reachRadius: 1.8,                    // m: defender must be this close to the ball to challenge
  baseSuccess: 0.35,                   // used when neither narration nor director decides
  cooldownSeconds: 3,                  // no second turnover within this time
  nearMissRecoverSeconds: 1.2,
  protect: ['goalBuildUp', 'penalty']  // never turn over between pass 1 and the shot of an API goal
},
goals: {
  types: ['openPlay', 'penalty', 'ownGoal', 'freeKick', 'corner', 'header', 'longShot'],
  minPassesBeforeShot: { openPlay: 3, header: 3, ownGoal: 0, penalty: 0, freeKick: 0, corner: 0, longShot: 0 },
  presetByType: { penalty: 'penalty', freeKick: 'freeKick', corner: 'corner', longShot: 'longShot',
                  openPlay: ['buildUp', 'counter'], header: ['corner', 'buildUp'], ownGoal: ['buildUp'] },
  attackers: [2, 8], defenders: [2, 8], // allowed ranges the Event worker may choose within
  cameraMargin: 2.5
},
learning: {
  maxStoredRuns: 20, maxExemplarsPerType: 2, maxLessons: 12,
  exemplarTokenBudget: 400, maxStoreBytes: 2000000
}
```

Role-specific overrides for reaction, speed and idle must keep working. Zones stay per role in this file.

## Phase 0: audit, normalization and baseline

1. Run `npm run build` and every non-browser check first. Record the baseline (pass or fail) per script.
2. Add `scripts/check-all.mjs` and `npm run check:all`. It runs all non-browser `check:*` scripts sequentially, prints a table, and exits non-zero on any failure. `check:all -- --browser` also runs `check-render`. No new dependencies.
3. Verify each fact in the section above. Write failing tests for the real ones.
4. Implement the canonical event format (`normalizeEvents`), run it from `App` load, `importMatch`, `events.js`, `context.js` and the director. Update `scenario-2-2.mjs`.
5. Replace all hidden time limits with data-driven values. Centralise the tail in `matchRules.tailSeconds`. Remove the 60 s clamps from `validate.js` and `repair.js`, so the length limit applies only through `applyReplayLimit` when the switch is on. Update `check-ai-pipeline`'s `t <= 60` assertion to apply only when the limit is enabled.
6. In `App.jsx`, replace the three copy-pasted default blocks with one `normalizeProjectMeta(meta)` function. Make `meta.ai` hold `{model, maxRetries, timeoutSec, maxCalls, maxRevisionRounds, maxTotalTokens}` with defaults from `matchRules.ai`.

**Checks:** build, `check:all`, plus new `check:events` (canonical format round-trips for all three legacy shapes).

## Phase 1: player engine, turnover, ball flight

Implement in `movementEngine.js` and a new `src/engine/turnover.js`.

1. **Rule order per tick** (first match wins): scripted action, has ball, teammate has ball, defending reaction, idle. Everything reads `matchRules`.
2. **Turnover** (the user's new defender rule):
   - A defending player may challenge when **all** hold: the ball is held or loose within `reachRadius` of him; the ball is inside his reaction radius; he is within his leash (a scripted tackle may exceed the leash and zone); the turnover cooldown has expired; the moment is not protected.
   - **Who decides success** (in this order): the narration for that moment (`params.turnover: 'success'|'fail'`), then the director script (`action.type:'tackle'` with `outcome`), then a **seeded** draw using `matchRules.turnover.baseSuccess`. Key the draw on `(seed, momentKey, tick)` so re-simulation is identical.
   - **On success:** `hold` moves to the defender and the ball attaches to him. `script.side` and the attacker/defender roles flip, so the new team's runners get support runs and forward carry behaviour, and the old team switches to press, cover and recover. Reset `state.mode`, `assignedTo`, `followStarted` and cooldowns for every player. The former carrier gets a short recovery delay.
   - **On failure:** a near-miss. The attacker keeps the ball, and the defender loses `nearMissRecoverSeconds`.
   - Turnovers are allowed in quiet play and non-goal build-up. They are **never** allowed between pass 1 and the shot of an API goal, and never inside a penalty.
3. **Ball flight:** the ball always travels between passer and receiver at `ball.passSpeed` or `ball.shotSpeed`. It never jumps, and it never restarts from the centre spot when the previous frame had a holder. Make `motion.js` follow ball flight and waypoints without altering positions.
4. **Also implement:** lines moving as units, an offside line (data-driven toggle), goalkeeper on the ball-to-goal line, acceleration limits, no overlaps (`spacing.minDistance`), possession-change transitions.
5. **Audit rules** in `simulationAudit.js`: add `A-TURNOVER` (reach distance at the moment of change, roles consistent afterwards, none in protected spans) and `A-CAMERA` (goal moments stay on the defender view; see Phase 3). Add both to the `rules` array and update the id list asserted in `check-rules.mjs`.

**Checks:** build, `check:engine` extended with fixed scenarios (carry, press, cover, support, offside line, goalkeeper line, turnover success, turnover near-miss, protected goal build-up, determinism with the same seed, different result with a different seed), `check:motion` (add a ball-continuity test: no per-sample ball step above `passSpeed * dt` outside a held restart), `check:movement`, `check:orientation`, `check:rules`.

## Phase 2: debug overlay, inspector, re-simulate

1. Overlay switches (zones, reaction radius, leash, home position, target lines) already partly exist. Make sure all five work from `matchRules` values and use the engine's real state.
2. Clicking a player shows the active rule and reason, including turnover state (for example "challenging B9: 1.4 m from ball, cooldown ready").
3. **Re-simulate** re-runs the engine on the **cached scripts** and never calls the AI. Show the before/after panel: replay length, passes, average distance, pressing time, leash breaks, overlaps, turnovers (success/near-miss).
4. Ghost-player toggle for the previous run (exists, verify it uses the new run).

**Checks:** build, `check:engine`, `check:rules`, and `check:render --browser` if Chromium is available.

## Phase 3: timeline engine, rule director, goal types, camera

1. **Timeline engine** (`src/engine/timeline.js`): orders opening lineup, kick-off, opening passes, build-up, event, reaction, reset, quiet phases, pre-substitution idle, the substitution walk, cards (a sent-off player leaves and the team reshapes), penalties, half-time swap with silent half-time substitutions, and full time. Use the **event's half**, never `minute > 45`. Stoppage time such as 45+3 stays in the first half. Substitution and card switches keep working by re-running the timeline. Times come from the real moment order and `matchRules.quietPhase`, never from hardcoded constants.
2. **Goal types:** add `src/engine/goalTypes.js`. `classifyGoal(event, narration)` returns one of `matchRules.goals.types` using API flags first (`penalty`, `ownGoal`, `missed`), then narration `params`/`preset`, then the director. Penalties are forced to the `penalty` preset. An own goal uses the opponent as `scorer` side for the score but keeps the API player. Pass-count validation reads `goals.minPassesBeforeShot[type]` instead of the fixed three.
3. **Presets as templates:** for every scored goal, the Event worker (or the rule director) picks a preset and attacker/defender counts. The preset builder produces **scripted targets and waypoints** that the player engine follows. It must not write final positions. Hidden players in the preset stay out of the simulation and audit. Clamp counts to `goals.attackers` / `goals.defenders`. Bad values degrade safely through `paramsWithDefaults`.
4. **Defender camera for the whole goal moment:** from the first build-up frame to the goal and the reaction, `field = fieldForAttacker(side, sw)`. The engine must keep the attack inside the camera half (`goals.cameraMargin`), so goal moments should start in or near the attacking half. Fall back to `full` for the **whole moment** (never frame by frame, to avoid flicker) only if an actor or holder genuinely cannot stay in view, and report it as a warning in the audit. Never silently.
5. **Rule director** (no API key): uses goal type, narration `params` (scorer, taker, sequence, outcome, turnover) and the learning priors when available. Turnovers by the rule director use the seeded draw.
6. **Replay length switch:** "Limit to 60 seconds" next to Generate, **default off**. Off means nothing is trimmed or time-compressed. On means `applyReplayLimit` drops whole moments by priority (goals and penalties, red cards, narrated moments, then the rest), keeps kick-off and full time, lists what was dropped, and says so if the goals alone do not fit.
7. Long replays still save. Keep IndexedDB storage and report save failures in the status line.

**Checks:** build, `check:importer`, `check:lineups`, `check:sim`, `check:timeline`, `check:presets`, `check:ai-validate`, `check:orientation`, `check:rules`, and a new `check:goals` (penalty detection from API flags, own goal, open-play minimum passes, preset choice per type, camera stays on the defender half for the whole goal moment, 45+3 stays in half one).

## Phase 4: the multi-agent engine (`src/agents/`)

Reuse `callOpenAI` and the Vite `/openai` proxy. Add:

- `bus.js`: typed JSON messages `{ id, from, to, type: 'task'|'result'|'critique'|'approve', moments, payload }`. Every message is logged.
- `budget.js`: `BudgetTracker({maxCalls, maxRevisionRounds, maxTotalTokens})`. It exposes `canCall()`, `record(usage)`, `estimate(moments)` and `snapshot()`. **Every** LLM call goes through it. When a cap is hit, stop calling and fall back to the rule director for the remaining moments.
- `workers.js`:
  - **Event worker:** goal type, preset, attacker and defender counts, outcome, turnover hint. Scored goals, penalties and missed penalties only.
  - **Behaviour worker:** ordered actions for narrated and red-card moments: pass, run, cross, shot, tackle (with outcome), save, take. Tactical intent only: forward runs, pressing, defending, catching the ball.
  - **Narration worker:** deterministic code, not an LLM. Maps names, numbers and location hints in the user's narration to player ids and lanes.
  - Each worker has its own strict JSON schema and a short system prompt, with **no coordinates**.
- `supervisor.js` (the Director): runs **plan -> build -> test -> feedback -> revise**.
  1. Moments in `llmMomentTypes` are batched by `batchSize` (default 8). Cache hits and rule-planned moments make no call. All other moments use the rule director.
  2. After the deterministic build, run `auditProject` and `validateProject`. Build a **compact failure digest** per moment: failed rules, offenders, reach distances, camera status, lines and leash breaks. The supervisor LLM sees the digest only, never the full project.
  3. The supervisor returns structured **directives**: `{momentKey, worker, issue, action: 'resend'|'lock'|'retarget'|'accept', note}`. `resend` sends only the failed moments back to the right worker with the errors. At most `maxRevisionRounds` rounds.
  4. If nothing fails, skip the supervisor call.
- `enforcer.js` (deterministic): applies directives and **forces** rule compliance. It re-places violating players into zone, caps speed and leash, restores camera and goal-type constraints, and re-runs the engine only on the affected span. Anything still failing after the caps is **flagged** in the validation panel, never hidden.
- `assistant.js`: an **empty interface only** (for example `registerAssistant(name, fn)`) so the match-highlights web search and scoreboard commentary can be added later. Do not implement search now. API facts and the user's narration always outrank any assistant.
- Keep the prompt layout cache-friendly: stable prefix first (rules, schema, lessons), per-batch data last.
- `directorPipeline.js` becomes a thin caller of the supervisor. Keep exports `generateMatch`, `buildDirectorMoments` and `applyAuthoritativeScores` so existing imports keep working. Keep a parseable user message containing `moments` and `validationErrors` for `check-ai-pipeline`, or update its mock deliberately.
- **Progress UI:** per-agent status (planning, building, testing, revising), calls used / cap, tokens used / cap, and the fallback count. Show an **estimated call count before the run** and the actual usage after. Add a downloadable agent log (JSON).

### Sidebar settings (Import -> Simulation -> AI generation)

Add these fields, stored in `D.meta.ai`, with the defaults from `matchRules.ai` and clamped to their ranges:

| Field | Default | Range |
| --- | --- | --- |
| Max LLM calls per generation | **12** | 1-60 |
| Max revision rounds | **2** | 0-5 |
| Max total tokens | 60000 | 5000-400000 |
| Model | gpt-4.1-mini | text |

Keep the existing retries and timeout fields. Changing a cap affects the next generation only. Show the estimate next to the Generate button.

**Checks:** build, `check:ai-context`, `check:ai-validate`, `check:ai-pipeline`, `check:goals`, `check:engine`, and a new `check:agents`:
- the budget caps stop calls exactly at the limit (calls, rounds, tokens)
- default caps are 12 and 2
- changing the caps in `D.meta.ai` changes behaviour
- the supervisor skips its call when the audit is clean
- a failing moment is sent back once and then falls back to the rule director
- the enforcer fixes a zone, speed and camera violation without any LLM output
- no worker schema contains coordinates
- the whole flow works with no API key and with a mocked failing API

Mock `fetch` as `check-ai-pipeline.mjs` does. Never call the network in checks.

## Phase 5: learning cache (accept/reject)

Local prompt-and-prior learning, not model training. Add `src/learning/{store,compact,priors}.js` and a new IndexedDB database `peakkick-learning`, separate from the project database.

1. **Candidate flow:** after every generation the result is a **pending candidate**, and the previous project is kept as a snapshot. A bar in the sidebar shows **Accept / Reject**, optional reason tags (wrong view, too many passes, bad press, unrealistic turnover, wrong preset, other) and a note.
   - **Accept:** keep the project, store the compact record.
   - **Reject:** restore the previous project snapshot (the user can still choose "keep it anyway"), and store only the tags, note and lessons.
2. **Compaction of an accepted run** (keep it small, cap `maxStoreBytes`):
   - the validated scripts for that match (used as the cache and the starting point on regeneration)
   - a profile: preset-by-goal-type frequencies, typical attacker/defender counts, passes before the shot, tempo mix, turnover rate (merged as running averages)
   - lessons: audit failures that were fixed, written as short sentences (for example "open-play goals use buildUp or counter, not corner")
3. **Use on the next generation, three ways:** 1-2 compact exemplars per moment type (within `exemplarTokenBudget`) in the prompt; the lessons list (up to `maxLessons`) added to `director.notes`; and the profile as priors for the rule director and for the seeded choices, so it works with no API key.
4. **Invalidation:** records store `rulesVersion`. When it changes, scripts are not reused (the profile is kept but marked stale). Evict the oldest beyond `maxStoredRuns`.
5. Add **export, import and reset** buttons for the learning store.

**Checks:** build, new `check:learning` (accept stores a compact record under the size cap; reject restores the previous project and stores lessons only; a `rulesVersion` change invalidates scripts; priors change the rule director output deterministically; export then import round-trips; eviction works), plus `check:ai-pipeline` and `check:agents`.

## Phase 6: editing, storage cleanup, dead code, README

1. **Locks:** a manual edit is kept on re-simulation. Locked players, keyframes and moments act as fixed targets, and editing a position updates the paths on both sides. "Regenerate this moment" re-plans only that moment.
2. **Storage:** `projectStorage` stays on IndexedDB with migration from localStorage. Remove the leftover direct `localStorage.getItem(LS)` initialiser in `App.jsx` once `loadProject` covers it. `check-render` currently seeds localStorage, so update it to seed IndexedDB or keep a documented migration path.
3. **Dead code:** grep every import, then remove `specialMoves.js` (if unused), duplicated constants (`behaviorConfig.js`, duplicate `MAX_PLAYER_SPEED`), the position-mutating parts of idle, reset and formation code now owned by the engine, and the celebration movement in `engine.draw`. Move any keeper-worthy behaviour into the engine first. Decide the legacy `importer.buildMatch` branch explicitly (see fact 9).
4. **README:** update architecture, rules file, turnover, goal types and camera, the agent flow, the budget settings and defaults, the learning cache, and the new scripts. Add `check:events`, `check:goals`, `check:agents`, `check:learning` and `check:all` to `package.json`.

**Checks:** build, `check:all`, and `check:all -- --browser` if Chromium is available.

## Final acceptance (run at the end)

- `npm run build` and `npm run check:all` pass with no skipped non-browser checks.
- Re-simulate never calls the AI. With the key removed, Generate still produces a full replay through the rule director.
- A generation never exceeds the sidebar caps (default 12 calls, 2 rounds).
- Every scored goal is on the defender view for the whole moment, or flagged with a warning. Penalties use the penalty preset. Open-play goals have at least three passes before the shot.
- Turnovers swap roles correctly, are seeded, and never occur inside goal build-ups.
- No file outside the engine changes player positions after simulation.
- No hardcoded behaviour constants outside `matchRules.js`.

## Phase report format

After each phase, reply with:

1. **Changed:** files added, changed or deleted, with one line each.
2. **Checks:** a table of build and each check with pass, fail or not run, and the reason for anything not run.
3. **Assertions changed:** each deliberate test change and why.
4. **Facts verified:** which "known" bugs were real and which were already fixed.
5. **Risks and open questions:** anything that needs the user's decision.
6. **Next:** the next phase, and whether it starts automatically.

## Do not

- Do not let any LLM output coordinates, and do not let any module except the player engine and enforcer move players.
- Do not invent API facts (goals, cards, substitutions, scorers, scores). Invention is allowed only in build-up detail.
- Do not exceed the budget caps, and do not make a call that bypasses `BudgetTracker`.
- Do not implement web search or scoreboard commentary now. Leave only the assistant interface.
- Do not mark a check as passed if it did not run.
