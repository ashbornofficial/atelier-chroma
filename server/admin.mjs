import { openStore } from './database.mjs';
import { hashPassword } from './auth.mjs';
import { emailSchema, passwordSchema, text } from './validation.mjs';

const name = text(100).parse(process.env.ADMIN_NAME || 'Store admin');
const email = emailSchema.parse(process.env.ADMIN_EMAIL);
const password = passwordSchema.parse(process.env.ADMIN_PASSWORD);
const db = openStore(process.env.DATABASE_PATH || 'data/satinade.sqlite');
try {
  const passwordHash = await hashPassword(password);
  const existing = db.prepare('SELECT id, role FROM users WHERE email = ?').get(email);
  if (existing?.role === 'customer') {
    throw new Error('This email belongs to a customer. Choose a separate admin email.');
  }
  if (existing) {
    db.prepare('UPDATE users SET name = ?, password = ? WHERE id = ?').run(name, passwordHash, existing.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    db.prepare('DELETE FROM resets WHERE user_id = ?').run(existing.id);
  } else {
    db.prepare("INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, 'admin')").run(name, email, passwordHash);
  }
  console.log('Admin account is ready.');
} finally {
  db.close();
}
