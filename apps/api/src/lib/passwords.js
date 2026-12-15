import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const parameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const derivedKey = await scrypt(password, salt, 64, parameters);
  return `scrypt$${parameters.N}$${parameters.r}$${parameters.p}$${salt.toString('hex')}$${derivedKey.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  const [algorithm, cost, blockSize, parallelization, saltHex, keyHex] = storedHash.split('$');
  if (algorithm !== 'scrypt' || cost !== String(parameters.N) || blockSize !== String(parameters.r) || parallelization !== String(parameters.p) || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const candidate = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, parameters);
  return expected.length === candidate.length && timingSafeEqual(expected, candidate);
}
