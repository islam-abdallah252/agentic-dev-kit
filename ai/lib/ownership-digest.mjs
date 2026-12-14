import crypto from 'crypto';

/**
 * Ownership line-ending normalization (byte-level).
 *
 * Algorithm:
 * 1. Input is a Buffer.
 * 2. If any NUL (0x00) byte exists, return the buffer unchanged (exact-only path).
 * 3. Otherwise replace every CRLF byte pair (0x0D 0x0A) with a single LF (0x0A).
 * 4. Do not convert lone CR, trim whitespace, alter tabs/spaces/BOM, or decode/re-encode.
 */
export function normalizeEolForOwnership(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (buf.includes(0)) return buf;
  let crlfCount = 0;
  for (let index = 0; index < buf.length - 1; index += 1) {
    if (buf[index] === 0x0d && buf[index + 1] === 0x0a) crlfCount += 1;
  }
  if (crlfCount === 0) return buf;
  const out = Buffer.allocUnsafe(buf.length - crlfCount);
  let writeAt = 0;
  for (let index = 0; index < buf.length; index += 1) {
    if (buf[index] === 0x0d && index + 1 < buf.length && buf[index + 1] === 0x0a) {
      out[writeAt++] = 0x0a;
      index += 1;
      continue;
    }
    out[writeAt++] = buf[index];
  }
  return out;
}

export function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Deterministic ownership digest: SHA-256 of normalizeEolForOwnership(buf).
 * NUL-containing buffers are not transformed, so the digest equals raw SHA-256.
 */
export function ownershipDigest(value) {
  return sha256(normalizeEolForOwnership(value));
}

/**
 * Backward-compatible ownership match: exact raw SHA-256 or ownership digest.
 */
export function hashMatchesOwnership(accepted, current) {
  if (!accepted) return false;
  const hashes = Array.isArray(accepted) ? accepted : [accepted];
  if (hashes.length === 0) return false;
  const exact = sha256(current);
  const digest = ownershipDigest(current);
  return hashes.includes(exact) || hashes.includes(digest);
}
