import matchRules from '../rules/matchRules.js';

export function normalizeLearning(learning = {}) {
  const runs = Array.isArray(learning.runs) ? learning.runs.slice(-matchRules.learning.maxStoredRuns) : [];
  const lessons = Array.isArray(learning.lessons)
    ? learning.lessons.slice(-matchRules.learning.maxLessons) : [];
  return {
    runs,
    lessons,
    exemplars: learning.exemplars && typeof learning.exemplars === 'object'
      ? learning.exemplars : {}
  };
}

export function recordLearningRun(project, result = {}) {
  const learning = normalizeLearning(project.meta?.learning);
  learning.runs.push({
    cacheKey: project.directorScripts?.cacheKey || null,
    source: project.directorScripts?.source || 'rule',
    validationIssues: project.validationReport?.length || 0,
    result: result.summary || null
  });
  learning.runs = learning.runs.slice(-matchRules.learning.maxStoredRuns);
  project.meta = project.meta || {};
  project.meta.learning = learning;
  const encoded = JSON.stringify(learning);
  if (encoded.length > matchRules.learning.maxStoreBytes) {
    learning.runs = learning.runs.slice(-Math.ceil(matchRules.learning.maxStoredRuns / 2));
  }
  return learning;
}
