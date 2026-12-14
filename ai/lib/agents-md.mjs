import crypto from 'crypto';

export const AGENTS_MANAGED_BEGIN = '<!-- ADK-MANAGED:BEGIN -->';
export const AGENTS_MANAGED_END = '<!-- ADK-MANAGED:END -->';
export const AGENTS_PROJECT_BEGIN = '<!-- ADK-PROJECT:BEGIN -->';
export const AGENTS_PROJECT_END = '<!-- ADK-PROJECT:END -->';
export const AGENTS_MANDATORY_PHRASES = ['ai/README.md', 'ai/core/lifecycle.md', 'Single-agent fallback'];
export const AGENTS_MAX_LENGTH = 6000;
export const AGENTS_REGION_FORMAT = 'regions-v1';

const REGION_MARKERS = [
  AGENTS_MANAGED_BEGIN,
  AGENTS_MANAGED_END,
  AGENTS_PROJECT_BEGIN,
  AGENTS_PROJECT_END,
];

// Official unmarked kit AGENTS.md body for the 1.2.0 / 1.3.0 pre-marker era.
// Official v2.0.0 AGENTS.md is already region-marked; receipt-less v2.0.0 → newer
// recovery uses managed-region digest equality against the current kit managed
// region (and region receipts), not this unmarked constant.
// SHA-256 9b1edc3878e74013ee78713c3cc8c877cd97fc59d574cce74f5acf5694d84d81.
export const OFFICIAL_UNMARKED_AGENTS_BODIES = [
  Buffer.from(
    '# Agent instructions\n' +
      '\n' +
      'Read `ai/README.md`, `ai/core/lifecycle.md`, and `ai/project/profile.json` before the first application edit.\n' +
      '\n' +
      'Follow the sequence in `ai/core/lifecycle.md`. If this tool cannot launch separate agents, use **Single-agent fallback** and say so.\n' +
      '\n' +
      'Do not copy `ai/rules/` into this file.\n'
  ),
];

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  return Buffer.from(String(value));
}

function isWhitespace(buffer) {
  for (const byte of buffer) {
    if (byte !== 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) return false;
  }
  return true;
}

export function parseAgentsRegions(value) {
  const buf = asBuffer(value);
  const positions = [];
  const lengths = [];
  for (const marker of REGION_MARKERS) {
    const needle = Buffer.from(marker);
    const first = buf.indexOf(needle);
    if (first < 0) return null;
    if (buf.indexOf(needle, first + needle.length) >= 0) return null;
    positions.push(first);
    lengths.push(needle.length);
  }
  const [managedBegin, managedEnd, projectBegin, projectEnd] = positions;
  if (
    !(
      managedBegin + lengths[0] <= managedEnd &&
      managedEnd + lengths[1] <= projectBegin &&
      projectBegin + lengths[2] <= projectEnd
    )
  ) {
    return null;
  }
  if (!isWhitespace(buf.subarray(0, managedBegin))) return null;
  if (!isWhitespace(buf.subarray(managedEnd + lengths[1], projectBegin))) return null;
  if (!isWhitespace(buf.subarray(projectEnd + lengths[3]))) return null;
  return {
    managed: buf.subarray(managedBegin + lengths[0], managedEnd),
    project: buf.subarray(projectBegin + lengths[2], projectEnd),
  };
}

export function agentsMarkerPresent(value) {
  const buf = asBuffer(value);
  return REGION_MARKERS.some((marker) => buf.includes(Buffer.from(marker)));
}

export function composeAgentsFile(template, projectBody) {
  const source = asBuffer(template);
  const parsed = parseAgentsRegions(source);
  if (!parsed) throw new Error('kit AGENTS.md region markers are invalid');
  const begin = Buffer.from(AGENTS_PROJECT_BEGIN);
  const end = Buffer.from(AGENTS_PROJECT_END);
  const projectStart = source.indexOf(begin) + begin.length;
  const projectEnd = source.indexOf(end, projectStart);
  return Buffer.concat([source.subarray(0, projectStart), asBuffer(projectBody), source.subarray(projectEnd)]);
}

/**
 * Shared AGENTS.md size metric for installer planning and validate.mjs.
 * Counts characters after UTF-8 decode and CRLF→LF normalization so LF and
 * CRLF encodings of the same logical text share one AGENTS_MAX_LENGTH budget.
 */
export function agentsPolicyLength(value) {
  return asBuffer(value).toString('utf8').replace(/\r\n/g, '\n').length;
}

export function agentsExceedsMaxLength(value) {
  return agentsPolicyLength(value) > AGENTS_MAX_LENGTH;
}

export function containsNul(value) {
  return asBuffer(value).includes(0);
}

/**
 * Whole-buffer phrase check for unmarked AGENTS.md eligibility.
 * Do not use this for marked-file validation; use managedRegionContainsMandatoryPhrases.
 */
export function containsMandatoryPhrases(value) {
  const text = asBuffer(value).toString('utf8');
  return AGENTS_MANDATORY_PHRASES.every((phrase) => text.includes(phrase));
}

/**
 * Mandatory phrases must appear inside the managed region of a marked AGENTS.md.
 * Returns false when markers are missing or malformed.
 */
export function managedRegionContainsMandatoryPhrases(value) {
  const parsed = parseAgentsRegions(value);
  if (!parsed) return false;
  return containsMandatoryPhrases(parsed.managed);
}

export function splitOfficialAgents(value, bodies = OFFICIAL_UNMARKED_AGENTS_BODIES) {
  const current = asBuffer(value);
  const matches = [];
  for (const official of bodies) {
    const index = current.indexOf(official);
    if (index < 0) continue;
    if (current.indexOf(official, index + official.length) >= 0) continue;
    matches.push({ official, index });
  }
  if (matches.length === 0) return null;
  matches.sort((left, right) => right.official.length - left.official.length);
  const best = matches[0];
  const tied = matches.filter((match) => match.official.length === best.official.length);
  if (tied.some((match) => !match.official.equals(best.official) || match.index !== best.index)) return null;
  return {
    official: best.official,
    prefix: current.subarray(0, best.index),
    suffix: current.subarray(best.index + best.official.length),
  };
}

export function sha256Buffer(value) {
  return crypto.createHash('sha256').update(asBuffer(value)).digest('hex');
}
