# Task: rebuild the match simulation in PeakKick Replay Studio

You are working in an existing React + Vite app. Replace the current movement and generation logic with a rule-driven simulation that looks like real football, so that I only need to touch up keyframes afterwards.

## How to work

- First read the code, including `scripts/`, and give me a short plan: files to add, change and delete. Wait for my approval.
- Work in the phases at the end. After each phase, run `npm run build` and the relevant `check:*` scripts, tell me what changed, and stop.
- Do not delete code until its replacement works and you have searched for every import of it.
- Do not read or print `.env`. Do not add dependencies without asking.

## Architecture (one direction only)

1. **Match data**: PitchAPI facts plus my optional narration. API facts always win.
2. **Match director (AI)**: returns a play script, never player coordinates.
3. **Timeline engine**: orders the moments of the match.
4. **Player engine**: moves all players and the ball on one shared clock.
5. **Keyframe writer**: turns the simulation into editable keyframes.
6. **Playback**: only interpolates keyframes.

After the player engine runs, nothing else may move players. Today positions are also changed by role-zone projection and speed capping in `motion.js`, formation enforcement, idle and reset insertion, `applySpecialMoves`, preset projection and the celebration code in `engine.js`. Move any behaviour worth keeping into the engine and remove the rest.

## One rules file: `src/rules/matchRules.js`

Every tunable number and the director's instructions live here, with a comment explaining the effect of each. No behaviour constants anywhere else. Validate it on load and report bad values clearly. Starting values (tune them):

```js
export default {
  replayLimit: { enabled: false, seconds: 60 },
  seed: 1,
  tickSeconds: 0.1,
  reaction: { enterRadius: 6, exitRadius: 10, delaySeconds: 0.35 },
  leash: { CB: 12, FB: 18, WB: 22, DM: 16, CM: 20, WM: 22, AM: 22, W: 24, SS: 20, ST: 20 },
  defending: { pressers: 1, coverers: 1, lineGap: 12, compactness: 0.35 },
  attacking: { supportRunners: 2, passChoice: 'bestOpen', pressureDistance: 3, dribbleSpeed: 5 },
  idle: { radius: 1.5, periodSeconds: 3 },
  speed: { outfield: 8, goalkeeper: 5, acceleration: 4 },
  spacing: { minDistance: 1.5 },
  ball: { passSpeed: 18, shotSpeed: 28 },
  quietPhase: { minSeconds: 6, maxSeconds: 12 },
  director: { model: 'gpt-4.1-mini', notes: `Tactics and narration rules in plain English.` }
};
```

Distances are metres. Role-specific overrides must be possible for reaction, speed and idle. Zones are defined per role in this file too.

## Player engine

Each player has a home position (formation slot, shifting with the ball and team phase), a role zone, a leash and a reaction radius. Derive the detailed role (CB, FB, DM, W, ST and so on) from the lineup grid. Each tick, apply the first matching rule:

1. **Scripted action** from the director (pass, run, cross, shot, save). It may take a player outside his zone, for example a CB going up for a corner.
2. **Has the ball**: move toward the opponent goal. If an opponent is within `pressureDistance`, pass. `bestOpen` scores teammates by open space, passing lane and forward progress; `closest` picks the nearest one. If nobody is available, shield or keep moving.
3. **Teammate has the ball**: the nearest runners offer support or run forward, then return. Others hold shape.
4. **Defending, and the ball or an opponent enters the reaction radius**: follow it. Stop when it is beyond `exitRadius` or following would exceed the leash, then return home. Only the allowed number of pressers and coverers may commit; the rest keep the line.
5. **Otherwise**: small idle movement around home.

Also implement: defender and midfield lines moving as units, an offside line, goalkeeper positioning on the ball-to-goal line, transitions when possession changes, acceleration limits, and no overlapping players. The ball always travels between passer and receiver over time; it never jumps. Same input and seed must give the same result.

## Timeline engine

Handles: opening lineup, kick-off and opening movements in each half, build-up, event, reaction (celebration, keeper), reset, quiet phases, idle movement before a substitution, the substitution walk, cards (a sent-off player leaves and the team reshapes), penalties, half-time side swap with silent half-time substitutions, and full time. Stoppage time such as 45+3 belongs to the first half. Use the event's half, not `minute > 45`. Reuse the presets as set-piece templates.

Substitution and card on/off switches must still work by re-running the timeline.

## Match director (AI)

- Input: lineups with player ids, events, stats, my narration (including `params` such as scorer, taker, sequence and outcome, which the current context builder drops) and `director.notes`.
- Call once per moment or small group of moments, passing where the previous one ended.
- Output (strict JSON schema): moment type, side, ordered actions `{type, from, to, lane, tempo}`, and outcome. No coordinates.
- Validate in code: players exist and are on the pitch, the sequence is possible, scorer, assist and score match the API. Retry once with the errors, then use a built-in rule-based director, which must also work with no API key.
- Cache the scripts in the project, so changing rules and re-simulating never calls the AI again.
- Never invent goals, cards or substitutions. Invented detail is allowed only for build-up.

## Replay length

- Add a "Limit to 60 seconds" switch next to Generate. **Default: off.**
- Off: include every API event, every narrated moment, openings, quiet phases and resets. No trimming and no time compression.
- On: choose moments by priority (goals, penalties, red cards, narrated moments, then the rest), keeping kick-off and full time. Drop whole moments rather than speeding players up. Show me what was dropped. If the goals alone do not fit, say so.
- Remove the hidden limits: the hardcoded 29.2, 29.4 and 58.8 times, the `MAX_SECONDS` checks, the 30-second cap on moving the last keyframe in `App.jsx`, and the 512-cue cap in `sound.js`.
- Long replays must still save. Move project storage from localStorage to IndexedDB with migration, and report save failures instead of ignoring them.

## Keyframes and editing

- Write a keyframe at every pass, shot and event, and otherwise about every second, with movement waypoints where paths curve.
- Make `motion.js` follow the waypoints and ball flight without altering positions.
- A manual edit is kept when re-simulating: locked players, keyframes or moments act as fixed targets. Editing a position updates the paths on both sides of it.
- Add "Regenerate this moment".

## Seeing the effect of rules

- A **Re-simulate** button that applies the current rules file to the cached scripts.
- A pitch overlay with switches for zones, reaction radius, leash, home position and target lines.
- Click a player to see which rule is active and why (for example "pressing B9: within 4.2 m").
- A before/after panel: replay length, passes, average distance moved, time spent pressing, leash breaks, overlaps.
- A toggle showing the previous run as faded ghost players.
- `npm run check:engine`: fixed scenarios asserting each rule above.

## Known bugs that must not survive

- `motion.js` keeps the ball with the passer until the segment ends, then jumps it. It also starts a free ball from the centre spot when the previous frame has a holder.
- `factsFrames` places event frames on starting positions, unmirrored in the second half.
- `validate.js` has the `home` and `away` camera halves reversed.
- Imported card events have `team` and `player`, but `events.js` reads `k` and `i`. Use one event format everywhere.

## Phases

1. Rules file, player engine, ball flight and a test scenario for one attack and one defence.
2. Debug overlay, player inspector and Re-simulate.
3. Timeline engine with the rule-based director, and the length switch.
4. AI director.
5. Editing locks, storage migration, removal of dead code, README update.
