import { db } from '../db/db';

export interface AlpacaCredentials {
  keyId: string;
  secretKey: string;
}

const KEY_ID = 'alpaca.keyId';
const SECRET = 'alpaca.secretKey';

let cache: AlpacaCredentials | null | undefined;

/** Credentials entered in the Settings page, or null if none. */
export async function getAlpacaCredentials(): Promise<AlpacaCredentials | null> {
  if (cache !== undefined) return cache;
  const [id, secret] = await db.secrets.bulkGet([KEY_ID, SECRET]);
  cache = id?.value && secret?.value ? { keyId: id.value, secretKey: secret.value } : null;
  return cache;
}

export async function saveAlpacaCredentials(c: AlpacaCredentials): Promise<void> {
  const keyId = c.keyId.trim();
  const secretKey = c.secretKey.trim();
  await db.secrets.bulkPut([
    { key: KEY_ID, value: keyId },
    { key: SECRET, value: secretKey },
  ]);
  cache = { keyId, secretKey };
}

export async function clearAlpacaCredentials(): Promise<void> {
  await db.secrets.bulkDelete([KEY_ID, SECRET]);
  cache = null;
}

/** Show only the last 4 characters of a key. */
export function maskKey(key: string): string {
  return key.length <= 4 ? '••••' : `••••${key.slice(-4)}`;
}
