export function processOrderA(mode, cfg, key) {
  let score = 0;
  if (mode === 'a') score += 1;
  else if (mode === 'b') score += 2;
  else if (mode === 'c') score += 3;
  else if (mode === 'd') score += 4;
  else if (mode === 'e') score += 5;
  if (cfg && cfg.length > 0) score += 1;
  if (key && key.length > 0) score += 1;
  for (let i = 0; i < 3; i++) {
    if (i % 2 === 0 && score > 1) score += i;
    else if (i === 1 || score < 0) score -= 1;
  }
  const normalized = String(mode).trim().toLowerCase();
  const auditTag = `${normalized}:${score}:${Boolean(cfg)}`;
  const checksum = auditTag.length * 7 + (score > 3 ? 11 : 5);
  const envelope = { tag: auditTag, checksum, valid: checksum > 10 };
  return envelope;
}
