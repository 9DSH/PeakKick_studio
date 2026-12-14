import { PRESETS } from './presets.js';

const normalizeText = (value) => String(value)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase()
  .trim();

export function resolvePlayer(D, side, ref) {
  const teamKey = side === 'A' || side === 'home' ? 'A' : side === 'B' || side === 'away' ? 'B' : null;
  if (!teamKey || ref == null || String(ref).trim() === '') {
    return { status: 'missing', ref, candidates: [] };
  }
  const players = D?.teams?.[teamKey]?.players || [];
  const raw = String(ref).trim();
  const id = raw.match(/^([AB])(\d+)$/i);
  if (id) {
    if (id[1].toUpperCase() !== teamKey) return { status: 'missing', ref, candidates: [] };
    const index = Number(id[2]);
    return players[index]
      ? { status: 'resolved', ref, id: `${teamKey}${index}`, player: players[index], index, team: teamKey, candidates: [] }
      : { status: 'missing', ref, candidates: [] };
  }
  const needle = normalizeText(raw);
  const matches = players.map((player, index) => {
    const derivedSurname = String(player.name || '').trim().split(/\s+/).at(-1);
    const values = [player.name, player.surname, derivedSurname, player.n, player.number]
      .filter((value) => value != null && String(value).trim() !== '')
      .map(normalizeText);
    return values.includes(needle) ? { player, index } : null;
  }).filter(Boolean);
  if (matches.length === 1) {
    const { player, index } = matches[0];
    return { status: 'resolved', ref, id: `${teamKey}${index}`, player, index, team: teamKey, candidates: [] };
  }
  return {
    status: matches.length ? 'ambiguous' : 'missing',
    ref,
    candidates: matches.map(({ player, index }) => ({
      id: `${teamKey}${index}`,
      name: player.name || `#${player.n || index + 1}`,
      number: player.n
    }))
  };
}

function stripCommentsAndTrailingCommas(source) {
  let out = '';
  let string = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i], next = source[i + 1];
    if (lineComment) {
      if (char === '\n') { lineComment = false; out += char; }
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; i++; }
      else if (char === '\n') out += char;
      continue;
    }
    if (string) {
      out += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') { string = true; out += char; }
    else if (char === '/' && next === '/') { lineComment = true; i++; }
    else if (char === '/' && next === '*') { blockComment = true; i++; }
    else out += char;
  }

  let clean = '';
  string = false;
  escaped = false;
  for (let i = 0; i < out.length; i++) {
    const char = out[i];
    if (string) {
      clean += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') string = false;
      continue;
    }
    if (char === '"') { string = true; clean += char; }
    else if (char === ',') {
      let next = i + 1;
      while (/\s/.test(out[next] || '')) next++;
      if (out[next] !== '}' && out[next] !== ']') clean += char;
    } else clean += char;
  }
  return clean;
}

function locateJsonError(error, source) {
  const match = String(error.message).match(/position\s+(\d+)/i);
  let offset = match ? Number(match[1]) : null;
  if (offset == null) {
    const stack = [];
    let string = false, escaped = false;
    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (string) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') string = false;
        continue;
      }
      if (char === '"') string = true;
      else if (char === '{' || char === '[') stack.push({ char, offset: i });
      else if (char === '}' || char === ']') {
        const open = stack.pop();
        if (!open || (open.char === '{') !== (char === '}')) { offset = i; break; }
      }
    }
    if (offset == null) offset = source.length;
  }
  const before = source.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  return `${error.message} (line ${line}, column ${column})`;
}

export function parseNarration(text) {
  let source = String(text || '').trim();
  source = source.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const clean = stripCommentsAndTrailingCommas(source);
  try {
    const data = JSON.parse(clean);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { data: null, error: 'JSON root must be an object.' };
    }
    return { data, error: null };
  } catch (error) {
    return { data: null, error: locateJsonError(error, clean) };
  }
}

function validateParam(spec, value, key) {
  if (spec.type === 'number') {
    const n = Number(value);
    if (value == null || String(value).trim() === '' || !Number.isFinite(n)) return `"${key}" must be a number.`;
    if (n < spec.min || n > spec.max) return `"${key}" must be between ${spec.min} and ${spec.max}.`;
  } else if (spec.type === 'enum' && !spec.enum.includes(value)) {
    return `"${key}" must be one of: ${spec.enum.join(', ')}.`;
  } else if (spec.type === 'array' && !Array.isArray(value)) {
    return `"${key}" must be an array.`;
  } else if (spec.type === 'object' && (!value || typeof value !== 'object' || Array.isArray(value))) {
    return `"${key}" must be an object.`;
  } else if (spec.type === 'player' && typeof value !== 'string' && typeof value !== 'number') {
    return `"${key}" must reference a player by name, shirt number, or id.`;
  } else if (spec.type === 'boolean' && typeof value !== 'boolean') {
    return `"${key}" must be true or false.`;
  } else if (spec.type === 'text' && typeof value !== 'string') {
    return `"${key}" must be text.`;
  }
  return null;
}

const isPlaceholder = (value) => value == null ||
  /^(?:null|none|n\/a|auto|todo|fill_me(?:_|$))/i.test(String(value).trim());

function normalizedFinishZone(value) {
  const text = normalizeText(value).replace(/[_-]/g, ' ');
  if (/outside|edge/.test(text)) return 'outside-box';
  if (/six yard|6 yard/.test(text)) return 'six-yard-box';
  if (/penalty|box/.test(text)) return 'penalty-area';
  return value;
}

function normalizeEvent(event) {
  const normalized = event && typeof event === 'object' && !Array.isArray(event)
    ? structuredClone(event)
    : {};
  const params = normalized.params && typeof normalized.params === 'object' && !Array.isArray(normalized.params)
    ? { ...normalized.params }
    : {};

  Object.entries(params).forEach(([key, value]) => {
    if (['taker', 'target', 'keeper', 'finisher', 'scorer', 'shooter'].includes(key) && isPlaceholder(value)) {
      delete params[key];
    } else if (key === 'sequence' && Array.isArray(value)) {
      params.sequence = value.filter((ref) => !isPlaceholder(ref));
    }
  });

  if (params.startZone != null) {
    const zone = normalizeText(params.startZone).replace(/[_-]/g, ' ');
    if (/own|defen|deep/.test(zone)) params.startZone = 'own-half';
    else if (/mid/.test(zone)) params.startZone = 'midfield';
    else if (/attack|final|opponent/.test(zone)) params.startZone = 'attacking-half';
    else delete params.startZone;
  }
  if (params.finishZone != null) params.finishZone = normalizedFinishZone(params.finishZone);
  if (params.shotFrom != null && params.finishZone == null) {
    const zone = normalizedFinishZone(params.shotFrom);
    if (['six-yard-box', 'penalty-area', 'outside-box'].includes(zone)) params.finishZone = zone;
  }

  if (Array.isArray(params.steps)) {
    const stepPlayers = params.steps.flatMap((step) => {
      if (!step || typeof step !== 'object') return [];
      return ['player', 'playerId', 'actor', 'receiver', 'holder'].map((key) => step[key])
        .filter((ref) => !isPlaceholder(ref));
    });
    if (stepPlayers.length) {
      params.sequence = [...new Set([...(params.sequence || []), ...stepPlayers])];
    }
  }
  if (params.outcome != null && /offside|disallowed|ruled out/i.test(String(params.outcome).trim())) {
    params.outcome = 'offside';
  }
  if ((!params.outcome || params.outcome === 'goal') &&
    params.countsAsGoal === false && /offside/i.test(params.disallowReason || '')) {
    params.outcome = 'offside';
  }

  normalized.params = params;
  return normalized;
}

export function normalizeNarration(document) {
  if (!document || !Array.isArray(document.narration)) return document;
  return {
    ...structuredClone(document),
    narration: document.narration.map(normalizeEvent)
  };
}

export function validateNarration(D, document) {
  const warnings = [];
  const events = [];
  if (!document || !Array.isArray(document.narration)) {
    return { events, warnings: ['Narration JSON must contain a narration array.'] };
  }
  document = normalizeNarration(document);
  if (document.version !== 3) warnings.push(`Expected narration version 3; received ${document.version ?? 'none'}.`);
  document.narration.forEach((event, index) => {
    const eventWarnings = [];
    for (const field of ['tempo', 'buildUp', 'pressure', 'lane', 'assistType', 'finishType', 'keeperAction', 'notes']) {
      if (event?.[field] != null && typeof event[field] !== 'string') {
        eventWarnings.push(`${field} must be text when provided.`);
      }
    }
    if (event?.passOrder != null &&
        (!Array.isArray(event.passOrder) || event.passOrder.some((player) => typeof player !== 'string'))) {
      eventWarnings.push('passOrder must be an array of player ids or names.');
    }
    if (event?.minute == null || String(event.minute).trim() === '' ||
      !Number.isFinite(Number(event.minute)) || Number(event.minute) < 0) {
      eventWarnings.push('Minute must be a non-negative number.');
    }
    const side = event?.side === 'A' || event?.side === 'home' ? 'A' : event?.side === 'B' || event?.side === 'away' ? 'B' : null;
    if (!side) eventWarnings.push('Side must be "home"/"away" or "A"/"B".');
    const definition = PRESETS[event?.preset];
    if (!definition) eventWarnings.push(`Unknown preset "${event?.preset}".`);
    const resolvedPlayers = [];
    const params = event?.params && typeof event.params === 'object' ? event.params : {};
    if (definition) {
      Object.entries(params).forEach(([key, value]) => {
        const spec = definition.params[key];
        if (!spec) {
          eventWarnings.push(`Unknown parameter "${key}" for ${definition.id}.`);
          return;
        }
        const issue = validateParam(spec, value, key);
        if (issue) eventWarnings.push(issue);
        if (spec.type === 'player' && side && value !== '') {
          const result = resolvePlayer(D, side, value);
          resolvedPlayers.push({ field: key, ...result });
          if (result.status !== 'resolved') eventWarnings.push(`${key}: ${result.status} player reference "${value}".`);
        }
        if (key === 'sequence' && Array.isArray(value) && side) {
          value.forEach((ref, position) => {
            const result = resolvePlayer(D, side, ref);
            resolvedPlayers.push({ field: `sequence[${position}]`, ...result });
            if (result.status !== 'resolved') eventWarnings.push(`sequence[${position}]: ${result.status} player reference "${ref}".`);
          });
        }
      });
    }
    const row = {
      index,
      minute: event?.minute,
      side,
      preset: event?.preset,
      text: event?.text || '',
      status: eventWarnings.length ? 'warning' : 'ready',
      players: resolvedPlayers,
      warnings: eventWarnings
    };
    events.push(row);
    eventWarnings.forEach((warning) => warnings.push(`Event ${index + 1}: ${warning}`));
  });
  return { events, warnings };
}
