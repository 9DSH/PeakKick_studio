# PeakKick Replay Studio (React + Vite)

## Run it in VS Code
1. Install Node.js LTS from https://nodejs.org (this includes npm).
2. Unzip this folder, then in VS Code use File > Open Folder and pick it.
3. Open the terminal (Terminal > New Terminal) and run:
   - `npm install`   (once)
   - `npm run dev`
4. Open the address it prints (usually http://localhost:5173) in Chrome or Edge.

Your work is saved automatically in IndexedDB. On first use, older localStorage projects are migrated automatically. Save failures are reported in the status line. Recording gives a .webm file; convert it to MP4 with HandBrake or `ffmpeg -i goal_replay.webm goal_replay.mp4`.

## Where things are
- `src/engine.js`  data model, movement interpolation, all canvas drawing (change the look here)
- `src/App.jsx`    state, toolbar, add/delete/reset keyframes, record
- `src/Board.jsx`  the canvas, animation loop, click logic (select, move, give the ball)
- `src/Timeline.jsx` timeline with draggable keyframes, goal marker, and copy-to-next editing
- `src/SidePanel.jsx` players, colors, face photos, text, import, and JSON tools
- `src/styles.css`
- `src/presets.js` shared event preset registry and builders
- `src/overlays/` scoreboard helpers, avatars, notifications, presentation clock, summaries, goal pop-ups and player spotlights
- `src/narration.js` narration parsing, player resolution and validation
- `src/behaviours.js` behaviour catalogue used by AI context and validation UI
- `src/ai/` OpenAI client, schemas, context, prompts, generation pipeline and validation

## Using it
- Click a dot, then click the pitch to move it in the selected keyframe.
- Give the ball to a player: click the ball, then click the player, or select a player and use **Attach ball to selected player**. The ball stays glued to him (also between keyframes, so dribbling works). Use **Detach ball** to leave it idle at its current position. The ball always sits on the player's edge, whatever his size (see HOLD_ANGLE and HOLD_GAP at the top of `engine.js`).
- Deselect: right-click the board or press Esc.
- Faces: click a player row in the Players tab, then Upload photo. Size, Zoom and Move sliders adjust it.

## Orientation rules

Team A is Home and Team B is Away. The `home` background always shows the physical bottom half (world y 0–52.5, goal at y=0); the `away` background always shows the physical top half (world y 52.5–105, goal at y=105). These background names do not identify the defending team. `sw=false` in the first half and `sw=true` in the second half; the swap changes which team defends the bottom.

For an attacking event, keep the camera on the defending team's half for the entire event. A defender whose goal is at y=0 uses `home`; a defender whose goal is at y=105 uses `away`. The field view is never rotated or flipped.

| Half | `sw` | Attacker | Defender | Defender goal | `field` | Attack direction on screen |
| --- | --- | --- | --- | --- | --- | --- |
| 1st | `false` | A | B | top (y=105) | `away` | up |
| 1st | `false` | B | A | bottom (y=0) | `home` | down |
| 2nd | `true` | A | B | bottom (y=0) | `home` | down |
| 2nd | `true` | B | A | top (y=105) | `away` | up |

Use the shared mapping:

```js
export const otherTeam = (team) => (team === 'A' ? 'B' : 'A');
export function fieldForDefender(defTeam, sw = false) {
  return ownGoalY(defTeam, sw) === 0 ? 'home' : 'away';
}
export function fieldForAttacker(atkTeam, sw = false) {
  return fieldForDefender(otherTeam(atkTeam), sw);
}
export function attackerForField(field, sw = false) {
  const wantedGoalY = field === 'home' ? 0 : 105;
  const defender = ['A', 'B'].find((team) => ownGoalY(team, sw) === wantedGoalY);
  return otherTeam(defender);
}
```

Use **⇄ Swap sides** in the selected keyframe's Timing & view section or in the Timeline to mirror the on-pitch positions and toggle orientation. By default it applies from that keyframe until the next half-time boundary; **This keyframe only** limits it to the selected frame.

## Broadcast overlays

All overlays are drawn directly on the 1080 x 1920 canvas, so they appear in browser playback and `.webm` recordings. Match > Overlays configures the channel logo, half-time and full-time summaries, and goal pop-ups. Events > Notifications replaces commentary with substitution and card pop-ups; notification edits and visibility survive re-simulation. Keyframe > Players > Spotlight adds a separate enlarged player photo and supports size, position, canvas placement and apply-to-next-keyframes.

The replay clock can include summary and goal holds. Keyframe times remain unchanged; the timeline, scrubbing and final replay duration use presentation time while players, ball, sound and match minutes keep match time. Holds count toward the optional 60-second limit and are never shortened below their minimum duration.

PitchAPI imports cache shots, xG, full-match statistics and half statistics with the project. The scoreboard displays possession, shots on target and cumulative xG. Missing API values are shown as `–`; old projects without shot data show **Re-import match to get xG**.

## Real match import (PitchAPI, free)
1. Get a free key at https://pitchapi.dev/get-api-key (no card, no request limit).
2. Copy `.env.example` to `.env` and paste your key after `PITCHAPI_KEY=`.
3. Restart `npm run dev` (the key is only read at start). The dev server adds it to the requests; the browser never sees it.
4. Open the Import tab, pick a date, press Find finished matches, click a match (or type a match ID like m_B8x2K9).
5. Importing loads real lineups, events, and stats but does not create simulated keyframes.
6. In **Import → Simulation**, configure the OpenAI model, pass counts, and idle timing, then choose **Generate with AI**. The project is cached locally; playback does not call either API.
7. Optional version-3 narration is generation context. API goals, cards, substitutions, scorers, minutes, score, and stats remain authoritative.

The director returns strict, action-only JSON (passes, runs, shots, and outcomes); it never supplies player coordinates. Invalid scripts are retried once, then the deterministic rule director supplies any missing moments. A keyframe writer places actions within formation role zones and adds the API-confirmed event frames. Successful scripts are cached with the project so replaying the same match does not require another model request. The generation status identifies when rule-based fallback was used.

Narration describes key moments, not every minute of play. Include the match minute, team, preset, and player references when known; omit details you are unsure about. References can be player ids such as `A3`, surnames, full names, or shirt numbers. Ambiguous and missing references are reported in Narration check.

### Narration JSON version 3

```json
{
  "version": 3,
  "match": { "home": "Real Madrid", "away": "Opponent" },
  "narration": [
    {
      "minute": 56,
      "side": "home",
      "preset": "counter",
      "text": "Fast break finished by Mbappe",
      "tempo": "fast",
      "buildUp": "counter",
      "passOrder": ["A7", "A8", "A9"],
      "pressure": "high",
      "lane": "right",
      "assistType": "through ball",
      "finishType": "low shot",
      "keeperAction": "dived",
      "notes": "Third-man run"
    }
  ],
  "kfs": []
}
```

`narration` is required; `kfs` remains optional for older project files. The parser accepts JSON in Markdown fences, with comments and trailing commas. Unknown details should be omitted rather than guessed. Narration informs generated build-up; it cannot change API facts.

### Preset reference

Generation uses a rule-led or multi-agent director. Event and behaviour workers return tactical actions only; they never return coordinates. A supervisor validates API facts, goal scorers, assist patterns, score and player availability before the keyframe writer uses a preset.

Preset groups are identified by `preset.momentKey` and survive re-simulation and preset switching. Every scored API goal is attached to exactly one preset moment. Own goals keep the actual player while crediting the opposing team.

The Presets tab inserts and edits preset definitions used as AI context and as an offline fallback. Preset keyframes share a group; timeline brackets show the group. Use the selected group's preset control to request a different preset while preserving its API facts and timing. Use **Players → Lineup check** to inspect detected rows, roles, raw API coordinates, position IDs, and fallback warnings; lock a corrected role there if needed. The Formation panel maps players to canonical formation slots by validated role rather than roster order. When adding an off-pitch player from the Players panel or Timeline, choose **Add in formation** or **Place on pitch** and click an empty pitch spot; roster additions beyond formation capacity remain on the bench.

| Preset | Main parameters |
| --- | --- |
| `corner` | Screen side, taker, target, box/edge player counts, outcome |
| `counter` | Attackers/defenders, start zone, ordered sequence, lanes, finisher, target, outcome |
| `penalty` | Taker, keeper, target side, outcome |
| `buildUp` | Involved players, pass count/sequence, scorer, outcome |
| `freeKick` | Distance, lateral position, taker, wall and box counts, direct/cross, outcome |
| `longShot` | Shooter, distance, angle, blockers, target, outcome |

Preset builders remain available as an offline fallback when switching a group's preset type. AI-generated preset changes preserve the group's API facts and timing.

Notes: lineups, subs, goals, cards and the full-time stats are real. In-play stats are estimates (the API has no per-minute stats), and the third row shows Corners. Not every competition has lineups; the Import tab tells you when one is missing. Check API-Football's terms before using the data in a monetized channel.

Generated replays can be longer than 60 seconds. The optional 60-second limit drops whole moments by priority instead of speeding up players or trimming passes. Cached projects remain playable offline; if no OpenAI key is available, generation uses the built-in rule director.

## Editing and re-simulation

- Use **Lock keyframe** to preserve that keyframe's fixed targets, or **Lock moment** to preserve every frame in the selected moment.
- Player edits are retained as manual-player targets. Editing a player's position also updates the movement path into and out of that keyframe.
- **Regenerate this moment** replaces only that cached director moment with the rule fallback, while preserving keyframe, moment, and player locks.
- **Re-simulate** applies the current rules to the cached scripts and the existing locked targets. The Behaviours panel shows before/after replay length, passes, movement, pressing, leash breaks, and overlaps.
- Projects are saved in IndexedDB. A legacy `peakkick-studio-v3` localStorage project is migrated once and removed only after a successful save.

### Behaviour motion

AI output is action-only; the keyframe writer derives player positions from formations, role zones, and those actions. Playback deterministically interpolates the saved keyframes and movement waypoints and attaches the ball to its holder without silently changing authoritative player positions. Use the movement audit to inspect role-zone and speed-rule issues.

### OpenAI development proxy

Set `OPENAI_API_KEY` in `.env` alongside `PITCHAPI_KEY` and restart `npm run dev`. The Vite-only `/openai` proxy adds the bearer credential server-side; it is never exposed to browser code. This proxy is development-only. A production deployment must provide an authenticated backend proxy and must not ship the API key to the browser.

The Timeline's **Copy to next** action copies player positions, ball position/attachment, and frame-local visibility into the next keyframe while preserving its timing and event details.

The Timeline can add an **Empty keyframe** (players off-pitch) or a **Reset lineup** keyframe (active players return to their formation). **Copy previous** optionally copies the prior frame's player and ball positions into the selected keyframe. AI generation inserts idle sequences after events, presets, and substitutions.

## PitchAPI lineup mapping

PitchAPI supplies `position_id` for every lineup player:

- StartXI: `position_id` is documented as a formation-grid slot, but its numeric
  role mapping is not documented. The importer detects rows from `pitch_y`, compares
  their sizes with the formation and its reverse, then assigns GK/DEF/MID/FWD by row.
  If coordinates are incomplete or inconsistent, it tries the provided lineup grid,
  numeric `position_id` slot order, then starter array order, and reports the fallback.
  Shirt number 1 is only used to break an ambiguous direction tie.
- Substitute: `0` goalkeeper, `1` defender, `2` midfielder, `3` attacker,
  `-1` unclassified (fallback: midfielder, with a warning). Substitute coordinates
  are not used to place the starting lineup.

Kickoff layouts put the goalkeeper at 5.5 m from their own goal and distribute the
outfield rows between 22 m and 46 m. The second-half restart rotates this same layout
and then applies silent half-time substitutions. In development, imports print each
team's raw starters and detected rows to the console. **Match → Display → Show lineup
debug** adds row:column, role, and position ID labels beside players while editing.

## AI generation and validation

### Overlays and notifications

Notifications are keyed by API event ID. Substitution swaps for one event are rendered as one stacked banner, while cards and commentary use per-keyframe banner controls. Selecting a keyframe in edit mode previews its banner without fade.

Centre pop-ups are per-keyframe, with goal, HT summary or FT summary kinds. Goal holds derive their frame and xG from the API event. HT and FT holds use period totals and the presentation clock.

The scoreboard is derived from the API at render time. Shots, shots on target and xG are cumulative between events; possession and official half totals come from PitchAPI period stats.

The **Behaviours & validation** panel lists the shared movement catalogue and the latest
validation report. The generated replay starts with deterministic lineup and kickoff
frames in each half; API goals, cards, substitutions, scorers, minutes, scores, and stats
remain authoritative. Generation validates role zones, speed, half orientation, opening
passes, goal sequences, and replay duration, then applies deterministic repair only as a
last resort. Select a validation error to seek its keyframe.

Run checks with `npm run build`, `npm run check:ai-context`, `npm run check:ai-validate`,
`npm run check:ai-pipeline`, and the focused importer, preset, narration, timeline,
lineup, orientation, sound, and visual checks.

## Stadium flash effects

Match > **Visual** controls photographer flashes and crowd flashes independently, including frequency, brightness, and size. Frequency `0` disables that source. The goal reaction multiplier briefly increases both flash rates after either team scores, then smoothly returns them to baseline. Scrubbing and recordings use the same deterministic schedule; **Preview flashes while editing** enables a live preview without changing project state. Settings are stored in project metadata and kept through reset, demo loading, match import, and AI generation.

Flash locations are source-image pixel coordinates in [`src/visualZones.js`](./src/visualZones.js), separated for the full, home, and away backgrounds. When artwork changes, adjust the photographer anchors and crowd polygons against the matching `public/bg-*.png`; points follow stretch/crop automatically. The away-half artwork has usable crowd only in narrow side strips below the header overlay, so flashes are restricted to those edges. In development, Match > Display > **Show visual flash zones** outlines the configured areas and anchors.

## Sound effects

Match > **Sound** includes the sound effects controls. Sounds use lightweight Web Audio synthesis by default, so no sound assets are bundled. Enable or disable the whole system, adjust the master and crowd levels, set the pass gap, and preview or customize individual cues. The event blend control adjusts the fade/overlap time between cue sounds and how quickly ambient levels transition.

Before the first upload, use **Choose project folder** and select the PeakKick project root. Browsers with File System Access support write directly to a `sound` directory there. In Brave or other browsers without that API, the Vite development server writes files into the current project’s `sound` directory; this server-side option is available while running `npm run dev`. The browser remembers the selected storage mode.

For a cue, press **Add sounds** and choose one or more WAV, MP3, OGG, or M4A files. When a cue has custom samples, playback randomly chooses one (avoiding the same sample twice in a row where possible); each uploaded item has its own preview/pause controls, volume, and remove action. Cues without uploaded samples use the synth. One-shot custom sounds may be 1.5 MB and 12 seconds; ambient samples may be 4 MB and 60 seconds. Files are decoded before saving. Project JSON keeps only sample metadata; audio files are excluded from exported JSON and AI prompts. Resetting the app or sound controls keeps uploaded files; remove them individually from the Sound panel when you want to delete them.

Playback uses presentation holds for half-time/full-time summaries and goal pop-ups instead of a text-free fade. At the second-half restart, lingering first-half cues are stopped and stadium ambience fades back in. Substitutions trigger both a referee whistle and a standalone stadium PA-style player announcement; the PA cue is not cross-faded with the next event. Configure or replace it under **Stadium PA**.

**Play** starts the mixed Web Audio output. Editing and timeline scrubbing remain silent. **Record .webm** adds the same mixed audio track to the video capture, where supported. The final replay tail leaves time for whistle and crowd decay. Reset sound controls or the full project without deleting uploaded files; use a sample’s **Remove** button in Match > Sound to delete it from disk.
