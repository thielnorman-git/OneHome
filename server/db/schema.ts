/**
 * SQLite schema. In every document table `data` holds the whole object as the API knows it and is
 * the only thing that gets written. The relational columns are generated from it, and the child
 * tables are filled by triggers, so they can be queried and indexed but never drift apart.
 *
 * Generated columns are `ANY` and nullable on purpose: clients may send incomplete or oddly typed
 * objects, which were always stored as they are.
 */
const column = (name: string, field: string) => `${name} ANY GENERATED ALWAYS AS (data ->> '$.${field}') VIRTUAL`;

const DOCUMENT = `position INTEGER NOT NULL, data TEXT NOT NULL CHECK (json_valid(data))`;

const table = (name: string, key: string, columns: string[]) =>
  `CREATE TABLE ${name} (${[key, DOCUMENT, ...columns].join(',\n  ')}) STRICT;`;

const id = 'id TEXT PRIMARY KEY';

/** Array or object at `path` of the new row as `json_each` source, empty if it has another type. */
const each = (path: string, type: 'array' | 'object') =>
  `json_each(CASE WHEN json_type(NEW.data, '${path}') = '${type}' THEN NEW.data -> '${path}' ELSE '${type === 'array' ? '[]' : '{}'}' END)`;

const fillTodoChildren = `
  INSERT INTO todo_assignees (item_id, profile_id, position)
    SELECT NEW.id, CAST(value AS TEXT), MIN(key) FROM ${each('$.assignedUserIds', 'array')}
    WHERE value IS NOT NULL GROUP BY CAST(value AS TEXT);
  INSERT INTO todo_assignees (item_id, profile_id, position)
    SELECT NEW.id, CAST(NEW.data ->> '$.assignedToProfileId' AS TEXT), 0
    WHERE NEW.data ->> '$.assignedToProfileId' IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM todo_assignees WHERE item_id = NEW.id);
  INSERT INTO todo_completions (item_id, profile_id, status, completed_at, completed_by_name, approved_at, approved_by)
    SELECT NEW.id, key, value ->> '$.status', value ->> '$.completedAt', value ->> '$.completedByName',
      value ->> '$.approvedAt', value ->> '$.approvedByProfileId'
    FROM ${each('$.completionsByUser', 'object')} WHERE type = 'object' GROUP BY key;
  INSERT INTO todo_reviews (item_id, profile_id, status, at, by_name)
    SELECT NEW.id, key, value ->> '$.status', value ->> '$.at', value ->> '$.byName'
    FROM ${each('$.reviews', 'object')} WHERE type = 'object' GROUP BY key;`;

const clearTodoChildren = `
  DELETE FROM todo_assignees WHERE item_id = OLD.id;
  DELETE FROM todo_completions WHERE item_id = OLD.id;
  DELETE FROM todo_reviews WHERE item_id = OLD.id;`;

const fillStreakDays = `
  INSERT INTO reward_streak_days (profile_id, day)
    SELECT NEW.profile_id, CAST(value AS TEXT) FROM ${each('$.completedDaysHistory', 'array')}
    WHERE value IS NOT NULL GROUP BY CAST(value AS TEXT);`;

const childOf = (name: string, columns: string) =>
  `CREATE TABLE ${name} (item_id TEXT NOT NULL REFERENCES todo_items(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL, ${columns}, PRIMARY KEY (item_id, profile_id)) STRICT;`;

const V1 = `
CREATE TABLE imports (domain TEXT PRIMARY KEY, source TEXT, sha256 TEXT,
  row_count INTEGER NOT NULL, imported_at TEXT NOT NULL) STRICT;
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK (json_valid(value))) STRICT;

${table('profiles', id, [
  column('name', 'name'),
  column('display_name', 'displayName'),
  `${column('role', 'role')} CHECK (role IN ('admin', 'parent', 'member'))`,
  column('color', 'color'),
  column('pin_hash', 'pinHash'),
  column('permissions', 'permissions'),
  column('personal_settings', 'personalSettings'),
  column('created_at', 'createdAt'),
  column('updated_at', 'updatedAt'),
])}

CREATE TABLE profile_sessions (
  token_hash TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  last_seen_at INTEGER NOT NULL) STRICT;
CREATE INDEX ix_sessions_profile ON profile_sessions(profile_id);

${table('todo_lists', id, [column('name', 'name'), column('color', 'color')])}
${table('todo_items', id, [
  'list_id TEXT NOT NULL REFERENCES todo_lists(id) ON DELETE CASCADE',
  column('title', 'title'),
  column('done', 'done'),
  column('status', 'status'),
  column('recurrence', 'recurrence'),
  column('points', 'points'),
  column('due_date', 'dueDate'),
  column('created_at', 'createdAt'),
])}
CREATE INDEX ix_todo_items_list ON todo_items(list_id, position);
${childOf('todo_assignees', 'position INTEGER NOT NULL')}
${childOf('todo_completions', 'status ANY, completed_at ANY, completed_by_name ANY, approved_at ANY, approved_by ANY')}
${childOf('todo_reviews', 'status ANY, at ANY, by_name ANY')}
CREATE TRIGGER todo_items_insert AFTER INSERT ON todo_items BEGIN ${fillTodoChildren} END;
CREATE TRIGGER todo_items_update AFTER UPDATE OF data ON todo_items BEGIN ${clearTodoChildren} ${fillTodoChildren} END;

${table('reward_accounts', 'profile_id TEXT PRIMARY KEY', [
  column('points', 'points'),
  column('current_streak', 'currentStreak'),
  column('longest_streak', 'longestStreak'),
  column('last_completed_date', 'lastCompletedDate'),
  column('last_bonus_cycle_key', 'lastStreakBonusCycleKey'),
])}
CREATE TABLE reward_streak_days (
  profile_id TEXT NOT NULL REFERENCES reward_accounts(profile_id) ON DELETE CASCADE,
  day TEXT NOT NULL, PRIMARY KEY (profile_id, day)) STRICT;
CREATE TRIGGER reward_accounts_insert AFTER INSERT ON reward_accounts BEGIN ${fillStreakDays} END;
CREATE TRIGGER reward_accounts_update AFTER UPDATE OF data ON reward_accounts BEGIN
  DELETE FROM reward_streak_days WHERE profile_id = OLD.profile_id; ${fillStreakDays} END;

${table('reward_chests', id, [column('tier', 'tier'), column('cost', 'cost'), column('active', 'active')])}
${table('reward_items', id, [column('title', 'title'), column('rarity', 'rarity'), column('active', 'active')])}
${table('reward_vouchers', id, [
  column('profile_id', 'profileId'),
  column('reward_id', 'rewardId'),
  column('won_at', 'wonAt'),
  column('redeemed', 'redeemed'),
])}
CREATE INDEX ix_vouchers ON reward_vouchers(profile_id, reward_id, won_at);
${table('reward_bonus_chests', id, [column('profile_id', 'profileId'), column('opened', 'opened'), column('granted_at', 'grantedAt')])}
${table('reward_ledger', id, [
  column('profile_id', 'profileId'),
  column('delta', 'delta'),
  column('balance_after', 'balanceAfter'),
  column('source', 'source'),
  column('created_at', 'createdAt'),
])}
CREATE INDEX ix_ledger ON reward_ledger(profile_id, created_at DESC);

${table('shopping_items', id, [
  column('name', 'name'),
  column('quantity', 'quantity'),
  column('category', 'category'),
  column('checked', 'checked'),
  column('added_at', 'addedAt'),
  column('synced_with_bring', 'syncedWithBring'),
  column('bring_item_key', 'bringItemKey'),
  column('created_by_profile_id', 'createdByProfileId'),
])}
${table('purchase_log', id, [
  column('name', 'name'),
  column('category', 'category'),
  column('purchased_at', 'purchasedAt'),
  column('source', 'source'),
])}
${table('shopping_suggestions', id, [column('profile_id', 'profileId'), column('name', 'name'), column('created_at', 'createdAt')])}
CREATE INDEX ix_suggestions ON shopping_suggestions(profile_id, created_at);
${table('shopping_decisions', id, [column('profile_id', 'profileId'), column('status', 'status'), column('at', 'at')])}
CREATE INDEX ix_decisions ON shopping_decisions(profile_id, at DESC);

CREATE TABLE telemetry_history (seq INTEGER PRIMARY KEY, data TEXT NOT NULL CHECK (json_valid(data)),
  ${column('ts', 'ts')}) STRICT;
`;

// ── Version 2: recipes, pantry, settings, rest of the hub, caches ───────────

const fillIngredients = `
  INSERT INTO recipe_ingredients (recipe_id, position, raw, name, normalized_key, amount, unit)
    SELECT NEW.id, key, value ->> '$.raw', value ->> '$.name', value ->> '$.normalizedKey',
      value ->> '$.amount', value ->> '$.unit'
    FROM ${each('$.structuredIngredients', 'array')} WHERE type = 'object';`;

const V2 = `
${table('recipes', id, [
  column('title', 'title'),
  column('source_type', 'sourceType'),
  column('source_url', 'sourceUrl'),
  column('created_at', 'createdAt'),
  column('updated_at', 'updatedAt'),
])}
CREATE TABLE recipe_ingredients (
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  raw ANY, name ANY, normalized_key ANY, amount ANY, unit ANY,
  PRIMARY KEY (recipe_id, position)) STRICT;
CREATE INDEX ix_ingredients_key ON recipe_ingredients(normalized_key);
CREATE TRIGGER recipes_insert AFTER INSERT ON recipes BEGIN ${fillIngredients} END;
CREATE TRIGGER recipes_update AFTER UPDATE OF data ON recipes BEGIN
  DELETE FROM recipe_ingredients WHERE recipe_id = OLD.id; ${fillIngredients} END;

${table('pantry_items', id, [
  column('name', 'name'),
  column('normalized_key', 'normalizedKey'),
  column('quantity', 'quantity'),
  column('unit', 'unit'),
  column('location', 'location'),
  column('in_stock', 'inStock'),
  column('updated_at', 'updatedAt'),
])}
CREATE INDEX ix_pantry_key ON pantry_items(normalized_key);
${table('catalog_products', id, [
  column('name', 'name'),
  column('normalized_key', 'normalizedKey'),
  column('category', 'category'),
  column('updated_at', 'updatedAt'),
])}
CREATE INDEX ix_catalog_key ON catalog_products(normalized_key);

-- One row per top-level field of the settings, secrets included (the file is owner-only)
${table('settings', 'key TEXT PRIMARY KEY', [])}

${table('meal_plan', id, [column('day', 'day')])}
${table('meal_calendar', 'date_key TEXT PRIMARY KEY', [
  column('breakfast', 'breakfast'),
  column('lunch', 'lunch'),
  column('dinner', 'dinner'),
])}
${table('media_presets', id, [column('kind', 'kind'), column('title', 'title'), column('profile_id', 'profileId')])}
${table('manual_devices', id, [column('ip', 'ip'), column('mac', 'mac')])}
${table('known_devices', 'device_key TEXT PRIMARY KEY', [column('ip', 'ip'), column('mac', 'mac')])}
${table('ignored_devices', id, [])}

${table('cache_webuntis_extras', 'source_id TEXT PRIMARY KEY', [column('synced_at', 'syncedAt')])}
${table('cache_webuntis_events', id, [
  'source_id TEXT NOT NULL REFERENCES cache_webuntis_extras(source_id) ON DELETE CASCADE',
  column('start', 'start'),
  column('title', 'title'),
])}
CREATE INDEX ix_webuntis_events ON cache_webuntis_events(source_id, position);
${table('cache_transit', id, [column('updated_at', 'updatedAt')])}
`;

/** One entry per schema version; `PRAGMA user_version` counts how many have been applied. */
export const MIGRATIONS: string[] = [V1, V2];
