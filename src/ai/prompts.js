export const SYSTEM_PROMPT = `You are a football replay keyframe planner. Return only JSON matching the supplied schema. Treat the supplied API facts as immutable. Invent only build-up movement. Coordinates are world metres (x 0..68, y 0..105). Use player ids A0.. and B0.. . Use only listed behaviours; keep every active player in their role zone except an API scorer or assister in its goal window, marked zoneExempt[id]="goal-involvement". Keep all frame sw values constant within each half (false in H1, true in H2). Set every attacking event camera field using fieldForAttacker(side, sw), never rotate the camera view. Use hold OR ball, not both. Return at least the requested number of passes after the deterministic lineupStart, include a kickoff, three passes + shot before each goal, and mark the required idle sequences with idle=true. In the match chunk, do not duplicate or change API fact frames; generate only build-up and idle frames around them. Stay within every frame's time window and speed cap.`;

export function chunkPrompt({ kind, context, previousPositions, detail, repairs = [] }) {
  return JSON.stringify({
    task: kind,
    context,
    previousChunkFinalPositions: previousPositions,
    chunkDetails: detail,
    validationErrorsToFix: repairs,
    output: { frames: 'Only frames belonging to this chunk, in ascending t order.' }
  });
}
