import * as Crypto from 'expo-crypto';
import * as SQLite from 'expo-sqlite';
import type { Contact } from './api';
import { vault } from './vault';

/*
 * Data that must be available offline, in a database encrypted with SQLCipher.
 * It is a copy of what the server has, so it can be thrown away if unreadable.
 */
const NAME = 'igotu.db';

async function encryptionKey(): Promise<string> {
  const existing = await vault.get('databaseKey');
  if (existing && /^[0-9a-f]{64}$/.test(existing)) return existing;
  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  await vault.set('databaseKey', key);
  return key;
}

async function open(): Promise<SQLite.SQLiteDatabase> {
  const key = await encryptionKey();
  const db = await SQLite.openDatabaseAsync(NAME);
  try {
    // Plain SQLite ignores "PRAGMA key" without an error and would store everything unencrypted.
    if (!(await db.getFirstAsync('PRAGMA cipher_version')))
      throw new Error('This build has no database encryption. Expo Go is not supported; use a development build.');
    await db.execAsync(`PRAGMA key = "x'${key}'"`);
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL);
    `);
    return db;
  } catch (err) {
    await db.closeAsync().catch(() => {});
    throw err;
  }
}

async function openOrRecreate() {
  try {
    return await open();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('This build')) throw err;
    // The key and the file no longer belong together. Start an empty copy.
    await SQLite.deleteDatabaseAsync(NAME).catch(() => {});
    return open();
  }
}

let opening: Promise<SQLite.SQLiteDatabase> | null = null;
async function database() {
  // After signing out, a late request must not put data back on the phone.
  if (!(await vault.get('token'))) throw new Error('Signed out');
  opening ??= openOrRecreate().catch(err => { opening = null; throw err; });
  return opening;
}

// One at a time: there is a single connection, so transactions must not overlap.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(action: () => Promise<T>): Promise<T> {
  const result = queue.then(action);
  queue = result.catch(() => {});
  return result;
}

export const loadContacts = () => inOrder(async (): Promise<Contact[]> => {
  const rows = await (await database()).getAllAsync<{ data: string }>('SELECT data FROM contacts ORDER BY position');
  return rows.map(r => JSON.parse(r.data));
});

export const saveContacts = (contacts: Contact[]) => inOrder(async () => {
  const db = await database();
  // Not withExclusiveTransactionAsync: it opens a second connection, which has no encryption key.
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM contacts');
    for (const [position, c] of contacts.entries())
      await db.runAsync('INSERT INTO contacts (id, position, data) VALUES (?, ?, ?)', c.id, position, JSON.stringify(c));
  });
});

export const deleteDatabase = () => inOrder(async () => {
  const current = opening;
  opening = null;
  if (current) await current.then(db => db.closeAsync()).catch(() => {});
  await SQLite.deleteDatabaseAsync(NAME).catch(() => {}); // fails when there is no file, which is fine
});
