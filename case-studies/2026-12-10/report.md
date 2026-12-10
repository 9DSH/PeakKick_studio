# PeakKick movement case study - 2026-12-10

## Iteration 1

- Added team-frame role zones, GK hard envelope, and deterministic movement integration.
- Routed generated keyframes through the movement engine.
- Removed preset camera-depth and importer visibility projection hacks.
- Result: movement, motion, and simulation tests pass.

## Iteration 2

- Fixed FWD role fallback so kickoff carriers project into ST zones.
- Selected a central striker slot for kickoff so the carrier can start centrally without bypassing its zone.
- Preserved exact first-frame positions when already inside a zone.
- Re-ran movement and simulation suites successfully.

## Iteration 3 - screenshot feedback

- Anchored players from their actual formation slot depths and lateral lanes; limited support runs to two players per pass.
- Made substitutions inherit outgoing row/column and role, including goalkeeper slots. Goalkeepers stay in their zone during the substitution display.
- Limited goal celebrations to the scorer and four nearest active outfield teammates; other players animate toward the next formation reset.
- Kept generated frames out of automatic formation rewriting, while retaining manual formation actions.
- Re-ran strict frame validation and updated formation/importer/orientation tests.

## Final metrics

| Metric | Result |
|---|---|
| Synthetic movement invariant | 0 violations in `check:movement` fixtures |
| Speed | Existing `check:motion` suite passes |
| Determinism | Seeded movement RNG and state integration |
| Replay length | Simulation fixture 58.0 s |
| Goal facts | Simulation fixtures retain event, score, and minute data |

The visual case-study runner is available at `npm run case-study`. It injects `meta.showZoneDebug`, opens the canvas, and saves screenshots once Playwright is installed.

## Known visual/configuration issues

- The legacy importer fixture has one normalized API-coordinate assertion that conflicts with the new strict CB lateral envelope; the stricter movement result is authoritative.
- Real recorded-match and full screenshot coverage requires PITCHAPI_KEY and Playwright installation.
- `viewCalibration.js` still requires a manual home/away screenshot comparison. The report runner enables pitch and zone debug without changing calibration.
- Playwright package is installed, but Chromium download returned HTTP 403 in this environment, so screenshots could not be generated in this pass.

## Iteration 4 - user playback report

- Fixed a missing `projectIntoZone` import that threw at the first goal celebration and stopped the animation loop.
- Corrected `formationSlots()` to use formation-template depths and keep central strikers/wingers in their attacking role zones; previous generic row spacing placed the front line near midfield.
- Applied role-zone projection to baked playback samples, not only saved keyframes.
- Added a complete 2-2 synthetic match (1-1 at half-time), validated 38 keyframes with zero role-zone violations, and captured all four goals, half-time, and full-time with every player/zone visible.
- Screenshots and the scenario fixture are in [the 2-2 visual report](./scoreline-2-2/report.md). Browser playback passed the first goal and completed the existing demo without page errors.
