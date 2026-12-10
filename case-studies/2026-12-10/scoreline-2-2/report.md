# Role-zone case study: 2-2

Synthetic match: Northbridge 2-2 Riverside, 1-1 at half-time. Each team scores once in each half.
All captures show a full pitch, all 22 players, their role labels, and role-zone outlines.
The fixture generator asserts all 38 keyframes have zero role-zone violations.

## Event screenshots

- 18' Northbridge goal (1-0): [goal-01-northbridge-18m.png](./goal-01-northbridge-18m.png)
- 41' Riverside goal (1-1): [goal-02-riverside-41m.png](./goal-02-riverside-41m.png)
- Half-time (1-1): [half-time-1-1.png](./half-time-1-1.png)
- 62' Northbridge goal (2-1): [goal-03-northbridge-62m.png](./goal-03-northbridge-62m.png)
- 84' Riverside goal (2-2): [goal-04-riverside-84m.png](./goal-04-riverside-84m.png)
- Full time (2-2): [full-time-2-2.png](./full-time-2-2.png)

## Reproduction

- Fixture: [scoreline-2-2.json](../../../fixtures/scoreline-2-2.json)
- Generate the fixture: `npm run scenario:2-2`
- Recapture the images with Playwright/Chromium installed: `npm run case-study`
- Browser playback test: playback passed the first goal and completed at full time without page errors.
