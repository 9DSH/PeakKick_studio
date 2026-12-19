import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadMatch } from '../src/importer.js';
import { generateMatch } from '../src/ai/directorPipeline.js';
import { statsAt } from '../src/overlays/matchStats.js';
import { buildPresentationHolds } from '../src/overlays/presentationClock.js';
import { goalRowsAt, minuteAt, scoreAt } from '../src/engine.js';
import { buildNotifications, cardIconSpec } from '../src/overlays/notifications.js';
import { buildGoalPopupData } from '../src/overlays/goalPopup.js';
import { periodStats } from '../src/overlays/summary.js';
import { rebuildDirectorTimelineFromCache } from '../src/ai/directorPipeline.js';
import { applyMovementEngine } from '../src/movementEngine.js';
import { applyReplayLimit } from '../src/timelineEngine.js';

const fixture = JSON.parse(await readFile(
  new URL('./fixtures/real-madrid-osasuna-2026-12-13.json', import.meta.url),
  'utf8'
));

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const text = String(url);
  let data;
  if (text.endsWith('/matches/m_0ZUVTx')) data = fixture.match;
  else if (text.endsWith('/lineups')) data = fixture.lineups;
  else if (text.endsWith('/events')) data = fixture.events;
  else if (text.endsWith('/stats')) data = fixture.stats;
  else if (text.endsWith('/shots')) data = fixture.shots;
  else if (text.endsWith('/live')) data = fixture.live;
  else throw new Error(`Unexpected fixture request: ${text}`);
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};

let D;
try {
  D = (await loadMatch('m_0ZUVTx')).D;
} finally {
  globalThis.fetch = originalFetch;
}
const project = await generateMatch(D, { model: 'gpt-4.1-mini' });

const rawGoals = (fixture.events.events || []).filter((event) => event.event_type === 'goal');
const rawCards = (fixture.events.events || []).filter((event) =>
  /card/i.test(event.event_type)
);
const rawSubs = (fixture.events.events || []).filter((event) =>
  event.event_type === 'substitution'
);

assert.ok(rawGoals.length > 0);
assert.ok(rawCards.length > 0);
assert.ok(rawSubs.length > 0);

for (const event of rawGoals) {
  const normalizedId = project.events.find((item) =>
    item.m === event.minute && item.team === (event.team_id === fixture.match.home_team.id ? 'A' : 'B')
  )?.id;
  assert.ok(normalizedId, `API goal at ${event.minute}' is normalized`);
  const momentFrames = project.kfs.filter((frame) =>
    frame.evId === normalizedId || frame.momentId === `api-${normalizedId}`
  );
  const goalFrames = project.kfs.filter((frame) =>
    frame.evId === normalizedId
  );
  assert.equal(goalFrames.length, 1,
    `API goal ${normalizedId} has exactly one fact frame`);
  assert.equal(goalFrames[0].comment?.type, 'goal');
  assert.ok(momentFrames.some((frame) => frame.preset),
    `API goal ${normalizedId} has preset stages`);
  assert.equal(project.kfs.filter((frame) => frame.comment?.type === 'goal').length,
    rawGoals.length,
    'goal count equals API scored-goal count');
}

let previousScore = [0, 0];
for (let time = 0; time <= (project.kfs.at(-1)?.t || 0); time += 0.1) {
  const minute = minuteAt(project, time);
  const frame = project.kfs.findLast((item) => item.t <= time + 1e-6) || project.kfs[0];
  if (frame.half === 1) assert.ok(minute <= 48);
  if (frame.half === 2) assert.ok(minute >= 45);
  const score = scoreAt(project, time);
  assert.ok(score[0] >= previousScore[0] && score[1] >= previousScore[1]);
  previousScore = score;
}

const frame65 = project.kfs.reduce((best, frame) =>
  Math.abs((frame.minute || 0) - 65) < Math.abs((best.minute || 0) - 65) ? frame : best,
  project.kfs[0]
);
assert.deepEqual(scoreAt(project, frame65.t), [2, 0],
  'running score at minute 65 equals goals already played');

let previousShots = [0, 0], previousSot = [0, 0], previousXg = [0, 0];
for (let minute = 0; minute <= 95; minute += 0.1) {
  const stats = statsAt(project, minute, minute <= 45 ? 'h1' : minute >= 90 ? 'full' : 'h2');
  stats.shots.forEach((value, index) => assert.ok(value >= previousShots[index]));
  stats.sot.forEach((value, index) => assert.ok(value >= previousSot[index]));
  (stats.xg || [0, 0]).forEach((value, index) => assert.ok(value >= previousXg[index]));
  previousShots = [...stats.shots];
  previousSot = [...stats.sot];
  previousXg = [...(stats.xg || [0, 0])];
}

const holds = buildPresentationHolds(project);
assert.equal(holds.filter((hold) => hold.type === 'goal').length, rawGoals.length);
assert.equal(holds.filter((hold) => hold.type === 'summary' && hold.data.period === 'h1').length, 1);
assert.equal(holds.filter((hold) => hold.type === 'summary' && hold.data.period === 'full').length, 1);

const ht = holds.find((hold) => hold.type === 'summary' && hold.data.period === 'h1');
const ft = holds.find((hold) => hold.type === 'summary' && hold.data.period === 'full');
assert.ok(ht.duration >= 5);
assert.ok(ft.duration >= 5);
const htFrame = project.kfs.find((frame) => frame.ph === 'HT');
assert.ok(htFrame);
assert.deepEqual(scoreAt(project, htFrame.t), [1, 0]);
const ftFrame = project.kfs.find((frame) => frame.ph === 'FT');
assert.ok(ftFrame);
assert.deepEqual(scoreAt(project, ftFrame.t), [5, 0]);
assert.equal(goalRowsAt(project, ftFrame.t, 'A').length,
  new Set(rawGoals.map((goal) => goal.player?.name)).size,
  'scoreboard lists each scorer once');

const notificationItems = buildNotifications(project);
const cardSettings = project.meta.overlays.notifications;
rawCards.forEach((card) => {
  const item = notificationItems.find((entry) =>
    entry.minute === card.minute && (entry.type === 'yellow' || entry.type === 'red')
  );
  if (!item) return;
  const spec = cardIconSpec(item, cardSettings);
  assert.ok(spec?.color,
    `card at ${card.minute}' has a visible ${item.type} icon`);
});
rawCards.forEach((card) => {
  const item = notificationItems.find((entry) =>
    entry.type === (card.event_type.toLowerCase().includes('red') ? 'red' : 'yellow') &&
    entry.minute === card.minute
  );
  if (!item) return;
  const frame = project.kfs.find((kf) => kf.evId === item.evId);
  assert.ok(!frame || frame.t != null);
});
rawSubs.forEach((sub) => {
  const matchingFrames = project.kfs.filter((kf) =>
    kf.subs?.some((swap) => swap.m === sub.minute) ||
    kf.htSubs?.some((swap) => swap.m === sub.minute)
  );
  if (matchingFrames.length) assert.ok(matchingFrames[0].t != null);
});

const variants = [
  ['rebuilt', rebuildDirectorTimelineFromCache(project)],
  ['resimulated', applyMovementEngine(structuredClone(project), { validate: false })],
  ['limited', applyReplayLimit(structuredClone(project), { enabled: true, seconds: 60 })]
];
variants.forEach(([label, variant]) => {
  rawCards.forEach((card) => {
    const event = variant.events?.find((item) =>
      item.kind === 'card' && Number(item.m) === card.minute
    );
    if (!event) return;
    const frame = variant.kfs.find((kf) => kf.evId === event.id);
    if (frame) assert.ok(frame.t != null, `${label} card notification frame exists`);
  });
  rawSubs.forEach((sub) => {
    const event = variant.events?.find((item) =>
      item.kind === 'sub' && Number(item.m) === sub.minute
    );
    if (!event) return;
    const frame = variant.kfs.find((kf) => kf.evId === event.id);
    if (frame) assert.ok(frame.t != null, `${label} substitution notification frame exists`);
  });
});

rawGoals.forEach((goal) => {
  const event = project.events.find((item) =>
    item.kind === 'goal' && item.m === goal.minute
  );
  if (!event) return;
  const frame = project.kfs.find((kf) => kf.evId === event.id);
  if (!frame) return;
  const popup = buildGoalPopupData(project, frame);
  assert.ok(popup.player.name || popup.player.surname || popup.player.n,
    `goal popup at ${goal.minute}' has a scorer`);
  assert.ok(popup.stats.some((stat) => stat.label === 'Minute'));
  assert.ok(popup.stats.some((stat) => stat.label === 'Score'));
  assert.ok(popup.stats.some((stat) => stat.label === 'Distance'));
  assert.ok(popup.stats.some((stat) => stat.label === 'Assist by'));
  assert.ok(!popup.stats.some((stat) => stat.label === 'Goal type'));
  assert.ok(!popup.stats.some((stat) => stat.label === 'Shot outcome'));
});

const h1Rows = periodStats(project, 'h1');
const ftRows = periodStats(project, 'full');
assert.ok(h1Rows.length > 0);
assert.ok(ftRows.length > 0);

const apiPeriods = fixture.stats.periods || [];
const apiH1 = apiPeriods.find((period) =>
  /firsthalf|1st|first/i.test(period.period || period.name || '')
);
const apiFull = apiPeriods.find((period) =>
  /^all$/i.test(period.period || period.name || '') ||
  /full/i.test(period.period || period.name || '')
);
const apiNames = (period) => (period?.groups || [])
  .filter((group) => !/^top stats$/i.test(group.group_name || group.name || ''))
  .flatMap((group) => (group.items || []).map((item) => item.title || item.key))
  .filter(Boolean);
const summaryNames = [
  'Ball possession',
  'Expected goals (xG)',
  'Shots on target',
  'Passes',
  'Accurate passes',
  'Duels won',
  'Keeper saves',
  'Yellow cards',
  'Red cards'
];
assert.deepEqual(h1Rows.map((row) => row.name), summaryNames);
assert.deepEqual(ftRows.map((row) => row.name), summaryNames);
apiH1?.groups?.forEach((group) => {
  (group.items || []).forEach((item) => {
    if (/^top stats$/i.test(group.group_name || group.name || '')) return;
    const name = item.title || item.key;
    if (name === 'Yellow cards' || name === 'Red cards') return;
    const row = h1Rows.find((entry) => entry.name === name);
    if (row) {
      assert.equal(String(row.values.A), String(item.home),
        `HT ${name} home equals API`);
      assert.equal(String(row.values.B), String(item.away),
        `HT ${name} away equals API`);
    }
  });
});
apiFull?.groups?.forEach((group) => {
  (group.items || []).forEach((item) => {
    if (/^top stats$/i.test(group.group_name || group.name || '')) return;
    const name = item.title || item.key;
    if (name === 'Yellow cards' || name === 'Red cards') return;
    const row = ftRows.find((entry) => entry.name === name);
    if (row) {
      assert.equal(String(row.values.A), String(item.home),
        `FT ${name} home equals API`);
      assert.equal(String(row.values.B), String(item.away),
        `FT ${name} away equals API`);
    }
  });
});

const notificationStarts = notificationItems.map((item) => {
  const frame = item.evId
    ? project.kfs.find((kf) => kf.evId === item.evId)
    : item.swapKey
      ? project.kfs.find((kf) =>
        (kf.htSubs || []).some((sub) => `${sub.k}:${sub.o}:${sub.i}` === item.swapKey))
      : null;
  return frame ? { type: item.type, minute: item.minute, frameT: frame.t, frameId: frame.id } : null;
}).filter(Boolean);
console.log('Case study metrics:', JSON.stringify({
  replayLength: project.kfs.at(-1)?.t || 0,
  keyframeCount: project.kfs.length,
  goalFactCount: project.kfs.filter((frame) =>
    frame.apiFact && frame.ev === 'goal' && frame.outcome === 'goal'
  ).length,
  htHoldTime: ht?.atMatchTime,
  ftHoldTime: ft?.atMatchTime,
  notificationStarts
}, null, 2));

console.log('Real fixture ground truth:', JSON.stringify({
  matchId: 'm_0ZUVTx',
  finalScore: [fixture.match.score_home, fixture.match.score_away],
  goals: rawGoals.map((event) => ({
    minute: event.minute,
    minuteAdded: event.minute_added,
    period: event.period,
    team: event.team_id,
    scorer: event.player?.name,
    penalty: event.is_penalty,
    ownGoal: event.is_own_goal,
    score: [event.score_home, event.score_away]
  })),
  cards: rawCards.map((event) => ({
    minute: event.minute,
    period: event.period,
    player: event.player?.name,
    type: event.event_type
  })),
  substitutions: rawSubs.map((event) => ({
    minute: event.minute,
    period: event.period,
    team: event.team_id,
    out: event.player?.name,
    in: event.sub_in_player?.name
  }))
}, null, 2));
