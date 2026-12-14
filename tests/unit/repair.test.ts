import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabases, openDatabase } from '../../server/db/connection.js';
import { looksBroken, repairMojibake } from '../../server/db/mojibake.js';
import { repairDatabase, repairJsonDir } from '../../server/db/repair.js';

/** What happened to the data: UTF-8 bytes read as Windows-1252, `layers` times. */
function garble(text: string, layers = 1): string {
  const high = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
  let current = text;
  for (let i = 0; i < layers; i++) {
    current = [...Buffer.from(current, 'utf8')]
      .map((byte) => (byte >= 0x80 && byte <= 0x9f ? high[byte - 0x80] : String.fromCharCode(byte)))
      .join('');
  }
  return current;
}

const TEXT = 'Heißes Öl, edelsüßes Paprikapulver – 180 °C „al dente“ 5 € 🧒 ☕️ 👨‍👩‍👧';

describe('repairMojibake', () => {
  it('undoes one to six layers', () => {
    expect(garble('heiß')).toBe('heiÃŸ');
    for (let layers = 1; layers <= 6; layers++) {
      expect(repairMojibake(garble(TEXT, layers)), `${layers} layers`).toEqual({ text: TEXT, layers });
    }
  });

  it('leaves clean text alone, including what looks like a sequence', () => {
    const clean = [
      TEXT,
      'Spaß“ Fuß… Maß– Ü” Ö“ Ä… 10ß€',
      'Crème brûlée à la française, São Paulo, Châteauneuf',
      '« É » ÂGE × 3 ½ ² µg — ™ ✓ →',
      'MÜLLER GRÖẞE ÄÖÜ',
      '',
    ];
    for (const text of clean) expect(repairMojibake(text), text).toEqual({ text, layers: 0 });
  });

  it('repairs the broken part of a mixed text and keeps the clean one', () => {
    expect(repairMojibake(`Süße ${garble('Äpfel', 2)} 🍎`).text).toBe('Süße Äpfel 🍎');
  });

  it('repairs a text whose non-breaking spaces were turned into plain ones', () => {
    const cleaned = (text: string, layers: number) => garble(text, layers).replace(/\s+/g, ' ');
    expect(cleaned('m.-große Zwiebel', 6)).not.toBe(garble('m.-große Zwiebel', 6));
    expect(repairMojibake(cleaned('m.-große Zwiebel', 6))).toEqual({ text: 'm.-große Zwiebel', layers: 6 });
    // A clean text keeps its spaces and is never read this way
    expect(repairMojibake('SÃ £ Â ok').layers).toBe(0);
  });

  it('keeps a text it could only repair in part', () => {
    const truncated = `${garble('Öl', 1)} ${garble('süß', 3).slice(0, 4)}`;
    expect(looksBroken(truncated)).toBe(true);
    expect(repairMojibake(truncated)).toEqual({ text: truncated, layers: 0 });
    expect(repairMojibake('kaputt �')).toEqual({ text: 'kaputt �', layers: 0 });
  });
});

describe('repair of stored data', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-test-repair-'));
  });

  afterEach(async () => {
    closeDatabases();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const broken = garble('Süßes Gemüse', 3);
  const password = garble('geheim-ß');

  function seed(): void {
    const db = openDatabase(dir);
    const insert = (table: string, key: string, id: string, data: unknown) =>
      db.prepare(`INSERT INTO ${table} (${key}, position, data) VALUES (?, 0, ?)`).run(id, JSON.stringify(data));
    insert('shopping_items', 'id', 'shop-1', {
      id: 'shop-1',
      name: broken,
      syncedWithBring: true,
      bringItemKey: broken.toLowerCase(),
    });
    insert('shopping_items', 'id', 'shop-2', { id: 'shop-2', name: 'Käse', syncedWithBring: true, bringItemKey: 'käse' });
    insert('recipes', 'id', 'rec-1', {
      id: 'rec-1',
      title: 'Eintopf',
      structuredIngredients: [{ raw: broken, name: broken, normalizedKey: broken.toLowerCase() }],
    });
    insert('settings', 'key', 'bring', { email: 'a@example.invalid', password });
    insert('settings', 'key', 'adminPasswordHash', password);
    db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run('hub.extra', JSON.stringify({ note: broken }));
    closeDatabases();
  }

  function stored(file: string, sql: string): unknown[] {
    const db = new Database(file, { readonly: true });
    try {
      return db.prepare(sql).pluck().all();
    } finally {
      db.close();
    }
  }

  const database = () => path.join(dir, 'onehome.db');
  const document = (table: string, key: string, id: string, file = database()) =>
    JSON.parse(stored(file, `SELECT data FROM ${table} WHERE ${key} = '${id}'`)[0] as string);
  const backups = async () => (await fs.readdir(dir)).filter((name) => name.startsWith('repair-backup-'));

  it('only reports without apply', async () => {
    seed();
    const before = await fs.readFile(database());
    const report = await repairDatabase(dir, false);

    expect(report.changes.map((c) => c.where)).toContain('shopping_items[shop-1].name');
    expect(report.changes.map((c) => c.where)).toContain('recipes[rec-1].structuredIngredients[0].raw');
    expect(report.backupDir).toBeUndefined();
    expect((await fs.readFile(database())).equals(before)).toBe(true);
    expect(await backups()).toEqual([]);
  });

  it('repairs the database after a backup, child tables and derived keys included', async () => {
    seed();
    const report = await repairDatabase(dir, true);

    expect(document('shopping_items', 'id', 'shop-1')).toEqual({
      id: 'shop-1',
      name: 'Süßes Gemüse',
      // Not matched against Bring! under the new name, or the reconcile would book it as bought
      syncedWithBring: false,
      bringItemKey: 'süßes gemüse',
    });
    expect(document('shopping_items', 'id', 'shop-2').syncedWithBring).toBe(true);
    expect(report.bringResets).toEqual(['Süßes Gemüse']);
    expect(stored(database(), 'SELECT raw FROM recipe_ingredients')).toEqual(['Süßes Gemüse']);
    expect(stored(database(), 'SELECT name FROM recipe_ingredients')).toEqual(['Süßes Gemüse']);
    expect(looksBroken(stored(database(), 'SELECT normalized_key FROM recipe_ingredients')[0] as string)).toBe(false);
    expect(stored(database(), 'SELECT value FROM kv')).toEqual([JSON.stringify({ note: 'Süßes Gemüse' })]);

    // Secrets are never rewritten
    expect(document('settings', 'key', 'bring').password).toBe(password);
    expect(document('settings', 'key', 'adminPasswordHash')).toBe(password);
    expect(report.unrepaired).toHaveLength(2);

    const backup = path.join(report.backupDir!, 'onehome.db');
    expect(document('shopping_items', 'id', 'shop-1', backup).name).toBe(broken);

    const again = await repairDatabase(dir, true);
    expect(again.changes).toEqual([]);
    expect(await backups()).toHaveLength(1);
  });

  it('refuses to apply while the database is open elsewhere', async () => {
    seed();
    const server = openDatabase(dir);
    server.prepare('SELECT COUNT(*) FROM shopping_items').get();

    await expect(repairDatabase(dir, true)).rejects.toThrow(/Stop OneHome/);
    expect(document('shopping_items', 'id', 'shop-1').name).toBe(broken);
    expect(await backups()).toEqual([]);
    // Looking is fine while it runs
    expect((await repairDatabase(dir, false)).changes.length).toBeGreaterThan(0);
  });

  it('repairs JSON files only with apply, keeping a copy of every changed one', async () => {
    const hub = JSON.stringify({ shoppingList: [{ id: 'shop-1', name: broken }] }, null, 2);
    const clean = '{"recipes":[{"title":"Käse 🧀"}]}';
    await fs.writeFile(path.join(dir, 'hub.json'), hub, 'utf8');
    await fs.writeFile(path.join(dir, 'recipes.json'), clean, 'utf8');

    expect((await repairJsonDir(dir, false)).changes).toHaveLength(1);
    expect(await fs.readFile(path.join(dir, 'hub.json'), 'utf8')).toBe(hub);
    expect(await backups()).toEqual([]);

    const report = await repairJsonDir(dir, true);
    expect(JSON.parse(await fs.readFile(path.join(dir, 'hub.json'), 'utf8')).shoppingList[0].name).toBe('Süßes Gemüse');
    expect(await fs.readFile(path.join(dir, 'recipes.json'), 'utf8')).toBe(clean);
    expect(await fs.readdir(report.backupDir!)).toEqual(['hub.json']);
    expect(await fs.readFile(path.join(report.backupDir!, 'hub.json'), 'utf8')).toBe(hub);
  });

  it('changes nothing if one of the JSON files is defective', async () => {
    const hub = JSON.stringify({ note: broken });
    await fs.writeFile(path.join(dir, 'hub.json'), hub, 'utf8');
    await fs.writeFile(path.join(dir, 'rewards.json'), '{ defekt', 'utf8');

    await expect(repairJsonDir(dir, true)).rejects.toThrow(/rewards\.json/);
    expect(await fs.readFile(path.join(dir, 'hub.json'), 'utf8')).toBe(hub);
    expect(await backups()).toEqual([]);
  });

  it('runs as a command, dry by default, and rejects unknown arguments', async () => {
    const hub = JSON.stringify({ note: broken });
    await fs.writeFile(path.join(dir, 'hub.json'), hub, 'utf8');
    const run = (...args: string[]) =>
      execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/db/repairCli.ts', ...args], {
        encoding: 'utf8',
        stdio: 'pipe',
      });

    expect(run('--json-dir', dir)).toMatch(/Dry run: 1 value/);
    expect(() => run('--json-dir', dir, '--aply')).toThrow(/Unknown or incomplete argument/);
    expect(await fs.readFile(path.join(dir, 'hub.json'), 'utf8')).toBe(hub);
  });
});
