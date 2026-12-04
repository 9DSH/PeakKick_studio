# PeakKick Replay Studio (React + Vite)

## Run it in VS Code
1. Install Node.js LTS from https://nodejs.org (this includes npm).
2. Unzip this folder, then in VS Code use File > Open Folder and pick it.
3. Open the terminal (Terminal > New Terminal) and run:
   - `npm install`   (once)
   - `npm run dev`
4. Open the address it prints (usually http://localhost:5173) in Chrome or Edge.

Your work is saved automatically in the browser (localStorage). Recording gives a .webm file; convert it to MP4 with HandBrake or `ffmpeg -i goal_replay.webm goal_replay.mp4`.

## Where things are
- `src/engine.js`  data model, movement interpolation, all canvas drawing (change the look here)
- `src/App.jsx`    state, toolbar, add/delete/reset keyframes, record
- `src/Board.jsx`  the canvas, animation loop, click logic (select, move, give the ball)
- `src/Timeline.jsx` timeline with draggable keyframes, goal marker, and copy-to-next editing
- `src/SidePanel.jsx` players, colors, face photos, text, import, and JSON tools
- `src/styles.css`
- `src/presets.js` shared event preset registry and builders
- `src/narration.js` narration parsing, player resolution and validation
- `src/narrationMerge.js` API/narration merge and replay budget fitting

## Using it
- Click a dot, then click the pitch to move it in the selected keyframe.
- Give the ball to a player: click the ball, then click the player, or select a player and use **Attach ball to selected player**. The ball stays glued to him (also between keyframes, so dribbling works). Use **Detach ball** to leave it idle at its current position. The ball always sits on the player's edge, whatever his size (see HOLD_ANGLE and HOLD_GAP at the top of `engine.js`).
- Deselect: right-click the board or press Esc.
- Faces: click a player row in the Players tab, then Upload photo. Size, Zoom and Move sliders adjust it.

## Orientation rules

The `sw` value on each keyframe determines which goal each team defends and attacks:

| Team | Half | Defending goal y | Attack direction |
| --- | --- | ---: | --- |
| Home | 1st | 0 | toward y=105 |
| Away | 1st | 105 | toward y=0 |
| Home | 2nd | 105 | toward y=0 |
| Away | 2nd | 0 | toward y=105 |

Use **⇄ Swap sides** in the selected keyframe's Timing & view section or in the Timeline to mirror the on-pitch positions and toggle orientation. By default it applies from that keyframe until the next half-time boundary; **This keyframe only** limits it to the selected frame.


## Real match import (PitchAPI, free)
1. Get a free key at https://pitchapi.dev/get-api-key (no card, no request limit).
2. Copy `.env.example` to `.env` and paste your key after `PITCHAPI_KEY=`.
3. Restart `npm run dev` (the key is only read at start). The dev server adds it to the requests; the browser never sees it.
4. Open the Import tab, pick a date, press Find finished matches, click a match (or type a match ID like m_B8x2K9).
5. To get the most accurate simulation, import the match first. The app supplies the real lineup, formation/grid positions, scorers, goals, cards, substitutions, and stats as context.
6. Open **AI / JSON** and choose **Copy narration prompt**. Give the prompt and your account of the important moments to a local AI, then paste its version-2 narration JSON back into the app. Narration can also be pasted before importing; it stays pending until the match is loaded.
7. Review the **Narration check** in Import, use **Re-simulate** after changing narration or filler settings, and refine keyframes and player positions by hand. Narration pending before import is consumed once; it is not silently reapplied to the next imported match. API facts win when narration conflicts with a real scorer, score, or event.

Narration describes key moments, not every minute of play. Include the match minute, team, preset, and player references when known; omit details you are unsure about. References can be player ids such as `A3`, surnames, full names, or shirt numbers. Ambiguous and missing references are reported in Narration check.

### Narration JSON version 2

```json
{
  "version": 2,
  "match": { "home": "Real Madrid", "away": "Opponent" },
  "narration": [
    {
      "minute": 56,
      "side": "home",
      "preset": "counter",
      "text": "Fast break finished by Mbappe",
      "params": {
        "attackers": 3,
        "defenders": 3,
        "sequence": ["A7", "A8", "A9"],
        "lanes": { "A7": "left", "A8": "center", "A9": "right" },
        "finisher": "A9",
        "shotTarget": "right-low",
        "outcome": "goal"
      }
    }
  ],
  "kfs": []
}
```

`narration` is required; `kfs` is optional and accepts raw keyframes (`mv` is supported). The parser accepts JSON in Markdown fences, with comments and trailing commas. Use `outcome: "offside"` for a disallowed goal, and omit unknown player references rather than writing placeholders such as `"FILL_ME_*"` or `"null"`. A narrated goal matched to an API goal uses the API scorer and score; unmatched narrated goals do not change the official score.

### Preset reference

The Presets tab inserts and edits the same preset definitions used by narration and automatic goal simulation. Preset keyframes share a group; timeline brackets show the group. Presets select attackers and defenders by their validated lineup roles, show the requested outfield count plus the defending goalkeeper, and keep defenders within the defending-half view. Use **Players → Lineup check** to inspect detected rows, roles, raw API coordinates, position IDs, and any fallback warnings; lock a corrected role there if needed. Manual role locks survive re-simulation. Kickoff frames use a validated own-half formation layout, and the second half rotates that same layout before applying half-time substitutions. The Formation panel maps players to canonical formation slots by validated role rather than roster order. Background players stay in formation across preset frames, while event actors and manually placed preset participants retain their intended positions. When adding an off-pitch player from the Players panel or Timeline, choose **Add in formation** or **Place on pitch** and click an empty pitch spot; roster additions beyond the formation capacity remain on the bench. Defensive preset players start in their imported formation positions and shift toward the ball over several frames. Goalkeepers stay near their own goal unless narration or a manual edit moves them. Automatic goal build-ups include at least three completed passes when two or more active outfield attackers are available. You can change parameters and regenerate that group, detach it, or add/remove a player from only the selected preset keyframe.

| Preset | Main parameters |
| --- | --- |
| `corner` | Screen side, taker, target, box/edge player counts, outcome |
| `counter` | Attackers/defenders, start zone, ordered sequence, lanes, finisher, target, outcome |
| `penalty` | Taker, keeper, target side, outcome |
| `buildUp` | Involved players, pass count/sequence, scorer, outcome |
| `freeKick` | Distance, lateral position, taker, wall and box counts, direct/cross, outcome |
| `longShot` | Shooter, distance, angle, blockers, target, outcome |

Unavailable or ambiguous players and invalid parameters produce warnings rather than aborting the import. Re-simulation uses the saved API source data. If a preset group has manual edits, the app asks whether to keep or regenerate it. The optional stat filler estimates a few quiet-period shots from final totals and possession; it does not represent real event locations.

Notes: lineups, subs, goals, cards and the full-time stats are real. In-play stats are estimates (the API has no per-minute stats), and the third row shows Corners. Not every competition has lineups; the Import tab tells you when one is missing. Check API-Football's terms before using the data in a monetized channel.

Generated replays are kept to 60 seconds or less. The Match tab controls auto-fitting after simulation; inserting or regenerating a preset never removes existing keyframes. Manual edits and event switches can exceed the limit; the Timeline flags overlong projects and **Fit to 60 s** rescales keyframe times while preserving their order and half-time markers.

The Timeline's **Copy to next** action copies player positions, ball position/attachment, and frame-local visibility into the next keyframe while preserving its timing and event details.

The Timeline can add an **Empty keyframe** (players off-pitch) or a **Reset lineup** keyframe (active players return to their formation). **Copy previous** optionally copies the prior frame's player and ball positions into the selected keyframe. Preset simulations automatically get an ungrouped formation reset after the preset; scored goals also receive a reset keyframe.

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

## Automatic simulation rules

Imported automatic simulation uses presets only for penalties and missed penalties.
Corner, counter, build-up, free-kick, long-shot, and stat-filler presets are never
selected automatically. All other goals use generic pass/shot/goal keyframes. Presets
remain available for narration events and manual insertion.

Imported matches begin with Home kick-off passes and include an Away kick-off sequence
after the second-half restart. Real goal/card/substitution events are never removed to
fit the replay; initial and idle keyframes shrink first. The replay target is 58.8 s.

Run the focused checks with `npm run check:importer`, `npm run check:presets`,
`npm run check:narration`, `npm run check:timeline`, `npm run check:lineups`, and
`npm run check:sim`.
