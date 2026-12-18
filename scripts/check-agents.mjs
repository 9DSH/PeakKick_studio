import assert from 'node:assert/strict';
import { createAgentBus } from '../src/agents/bus.js';
import { BudgetTracker } from '../src/agents/budget.js';
import {
  EventWorkerSchema,
  BehaviourWorkerSchema,
  buildEventWorkerPayload,
  buildBehaviourWorkerPayload,
  narrationWorker
} from '../src/agents/workers.js';
import { normalizeLearning, recordLearningRun } from '../src/agents/learning.js';

const bus = createAgentBus();
const message = bus.send({
  id: 'm1', from: 'supervisor', to: 'event-worker',
  type: 'task', moments: ['api-g1'], payload: { preset: 'counter' }
});
assert.equal(message.type, 'task');
assert.equal(bus.list().length, 1);

const budget = new BudgetTracker({ maxCalls: 2, maxRevisionRounds: 1, maxTotalTokens: 1000 });
assert.equal(budget.canCall(), true);
budget.record({ total_tokens: 400 });
budget.record({ total_tokens: 400 });
assert.equal(budget.canCall(), false);
assert.equal(budget.snapshot().calls, 2);

assert.equal('coordinates' in EventWorkerSchema.properties, false);
assert.equal('coordinates' in BehaviourWorkerSchema.properties, false);
assert.equal('x' in EventWorkerSchema.properties, false);
assert.equal('y' in BehaviourWorkerSchema.properties, false);

const eventPayload = buildEventWorkerPayload({}, {
  key: 'api-g1', event: { id: 'g1', penalty: true, outcome: 'goal' }
});
assert.equal(eventPayload.goalType, 'penalty');

const behaviourPayload = buildBehaviourWorkerPayload({
  teams: { A: { players: [{ name: 'A', n: 9, role: 'FWD' }] } }
}, { key: 'n1', side: 'A', half: 1, minute: 20 });
assert.equal(behaviourPayload.players[0].id, 'A0');

const narration = narrationWorker({ text: 'Attack down the left', params: { sequence: ['A9'] } }, {
  teams: { A: { players: [{ name: 'A9' }] } }
});
assert.equal(narration.lane, 'left');

const learningProject = {
  meta: { learning: { runs: [], lessons: [], exemplars: {} } },
  directorScripts: { cacheKey: 'test-cache', source: 'rule' },
  validationReport: []
};
recordLearningRun(learningProject);
assert.equal(normalizeLearning(learningProject.meta.learning).runs.length, 1);

console.log('Multi-agent bus, budget and worker schema checks passed.');
