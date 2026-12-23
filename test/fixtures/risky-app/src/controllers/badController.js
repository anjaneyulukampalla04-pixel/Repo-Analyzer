import fs from 'node:fs';
import { processOrderA } from '../services/copyA.js';

const STRIPE_SECRET = 'sk_live_99887766554433221100';

export async function handleOrderRequest(req, res, db) {
  const cfg = fs.readFileSync('config.json', 'utf8');
  const rows = await db.query(`SELECT * FROM users WHERE id = ${req.body.userId}`);
  const items = [];
  for (const id of req.body.itemIds || []) {
    const item = await db.query('SELECT * FROM items WHERE id = $1', [id]);
    items.push(item);
  }
  try {
    const result = processOrderA(req.body.mode, cfg, STRIPE_SECRET);
    res.json({ rows, items, result });
  } catch (err) {
  }
}
