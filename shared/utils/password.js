import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(derive);
const settings = {N:32768,r:8,p:3,maxmem:64*1024*1024};

export async function hashPassword(password) {
  const salt = randomBytes(24);
  const value = await scrypt(password,salt,64,settings);
  return 'scrypt$' + salt.toString('hex') + '$' + value.toString('hex');
}

export async function matchPassword(password, hash) {
  const [,salt,stored] = (hash || '').split('$');
  const exists = /^[a-f0-9]{48}$/.test(salt || '') && /^[a-f0-9]{128}$/.test(stored || '');
  const value = await scrypt(password,Buffer.from(exists?salt:'0'.repeat(48),'hex'),64,settings);
  return exists && timingSafeEqual(value,Buffer.from(stored,'hex'));
}
