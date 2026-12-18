import matchRules from '../rules/matchRules.js';

export class BudgetTracker {
  constructor(options = {}) {
    this.maxCalls = Number(options.maxCalls ?? matchRules.ai.maxCalls);
    this.maxRevisionRounds = Number(options.maxRevisionRounds ?? matchRules.ai.maxRevisionRounds);
    this.maxTotalTokens = Number(options.maxTotalTokens ?? matchRules.ai.maxTotalTokens);
    this.calls = 0;
    this.revisionRounds = 0;
    this.totalTokens = 0;
  }
  canCall() {
    return this.calls < this.maxCalls && this.totalTokens < this.maxTotalTokens;
  }
  record(usage = {}) {
    this.calls++;
    this.totalTokens += Number(usage.total_tokens ?? usage.totalTokens ?? 0);
  }
  estimate(moments = []) {
    return Math.max(500, moments.length * 220);
  }
  snapshot() {
    return {
      calls: this.calls,
      revisionRounds: this.revisionRounds,
      maxCalls: this.maxCalls,
      maxRevisionRounds: this.maxRevisionRounds,
      totalTokens: this.totalTokens,
      maxTotalTokens: this.maxTotalTokens
    };
  }
}
