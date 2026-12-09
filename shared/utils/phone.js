export function normalizePhone(value) {
  if (typeof value !== 'string' || !/^(?:\+)?[\d ().-]{8,22}$/.test(value.trim())) return null;
  const raw = value.trim();
  const digits = raw.replace(/\D/g,'');
  if (raw.startsWith('+') && !digits.startsWith('84')) return null;
  const national = digits.replace(/^(?:0084|84)(?=[1-9])/,'0');
  return /^0[1-9]\d{8,9}$/.test(national) ? national : null;
}
