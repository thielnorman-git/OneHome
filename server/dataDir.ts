import path from 'node:path';

/**
 * Resolves the central OneHome data directory.
 * Respects `ONEHOME_DATA_DIR` when set (e.g. for isolated tests or custom deployments),
 * falling back to `<cwd>/data`.
 */
export function getDataDir(): string {
  return process.env.ONEHOME_DATA_DIR
    ? path.resolve(process.env.ONEHOME_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}
