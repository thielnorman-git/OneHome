import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const writeQueues = new Map<string, Promise<void>>();

/**
 * Atomically writes a JSON file via a unique temporary file + rename,
 * serialized per target path so concurrent writes never interleave or truncate.
 */
export async function writeJsonAtomic(
  filePath: string,
  data: unknown,
  options?: { compact?: boolean; mode?: number }
): Promise<void> {
  const resolved = path.resolve(filePath);
  const prev = writeQueues.get(resolved) ?? Promise.resolve();

  const run = prev
    .catch(() => {
      // Previous write failure must not stall subsequent writes
    })
    .then(async () => {
      const dir = path.dirname(resolved);
      await fs.mkdir(dir, { recursive: true });
      const content = options?.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
      const tmpPath = `${resolved}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;

      try {
        await fs.writeFile(tmpPath, content, {
          encoding: 'utf8',
          ...(options?.mode !== undefined ? { mode: options.mode } : {}),
        });

        // Retry rename briefly on Windows if AV/indexer momentarily locks the target
        let lastErr: unknown;
        for (let attempt = 0; attempt < 4; attempt++) {
          try {
            await fs.rename(tmpPath, resolved);
            return;
          } catch (err: unknown) {
            lastErr = err;
            const code = (err as NodeJS.ErrnoException)?.code;
            if ((code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') && attempt < 3) {
              await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
        throw lastErr;
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }
    });

  writeQueues.set(resolved, run);
  try {
    await run;
  } finally {
    if (writeQueues.get(resolved) === run) {
      writeQueues.delete(resolved);
    }
  }
}
