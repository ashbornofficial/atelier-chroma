import { BRAND_NAME } from '../src/store/brand.ts';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { DEFAULT_SETTINGS } from '../src/store/model.ts';

export function openStore(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('customer', 'admin'))
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS resets (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reset_expiry ON resets(expires);
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id),
      email TEXT NOT NULL, created_at TEXT NOT NULL, request_key TEXT NOT NULL, request_hash TEXT NOT NULL,
      address TEXT NOT NULL, quote TEXT NOT NULL, seller TEXT NOT NULL,
      method TEXT NOT NULL, method_label TEXT NOT NULL, manual_instructions TEXT NOT NULL,
      payment_status TEXT NOT NULL DEFAULT 'unpaid', status TEXT NOT NULL DEFAULT 'placed',
      payment_reference TEXT, provider_reference TEXT, payment_url TEXT, payment_started INTEGER NOT NULL DEFAULT 0, payment_attempt INTEGER NOT NULL DEFAULT 1,
      carrier TEXT, tracking_code TEXT,
      UNIQUE(user_id, request_key)
    );
    CREATE TABLE IF NOT EXISTS coupons (
      code TEXT PRIMARY KEY, value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS coupon_redemptions (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      code TEXT NOT NULL REFERENCES coupons(code)
    );
    CREATE INDEX IF NOT EXISTS coupon_redemption_code ON coupon_redemptions(code);
    CREATE TABLE IF NOT EXISTS order_history (
      id INTEGER PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      kind TEXT NOT NULL CHECK (kind IN ('placed', 'processing', 'shipped', 'delivered', 'cancelled', 'paid', 'review')),
      occurred_at TEXT NOT NULL,
      UNIQUE(order_id, kind)
    );
    CREATE INDEX IF NOT EXISTS order_created_date ON orders(created_at DESC);
    CREATE INDEX IF NOT EXISTS order_user_date ON orders(user_id, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS provider_order ON orders(method, provider_reference) WHERE provider_reference IS NOT NULL;
    CREATE TABLE IF NOT EXISTS payment_events (
      method TEXT NOT NULL, event_id TEXT NOT NULL, order_id TEXT NOT NULL REFERENCES orders(id),
      created_at TEXT NOT NULL, PRIMARY KEY (method, event_id)
    );
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY, dedupe_key TEXT NOT NULL UNIQUE, order_id TEXT REFERENCES orders(id),
      recipient TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}',
      attempts INTEGER NOT NULL DEFAULT 0, next_attempt INTEGER NOT NULL DEFAULT 0,
      sent_at TEXT, failed INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.prepare('INSERT OR IGNORE INTO settings VALUES (1, ?)').run(JSON.stringify(DEFAULT_SETTINGS));
  if (db.prepare('PRAGMA user_version').get().user_version < 1) {
    transaction(db, () => {
      db.prepare(`
        UPDATE settings
        SET value = json_set(value, '$.sellerName', ?)
        WHERE id = 1 AND json_extract(value, '$.sellerName') = ?
      `).run(BRAND_NAME, 'Satinade');
      db.exec('PRAGMA user_version = 1');
    });
  }
  return db;
}

export function transaction(db, operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function getSettings(db) {
  return { ...DEFAULT_SETTINGS, ...JSON.parse(db.prepare('SELECT value FROM settings WHERE id = 1').get().value) };
}

export function queueEmail(db, { key, orderId = null, recipient, kind, payload = {} }) {
  db.prepare(`
    INSERT OR IGNORE INTO outbox (dedupe_key, order_id, recipient, kind, payload)
    VALUES (?, ?, ?, ?, ?)
  `).run(key, orderId, recipient, kind, JSON.stringify(payload));
}
