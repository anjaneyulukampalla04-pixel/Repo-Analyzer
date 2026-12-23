import pg from 'pg';

const pool = new pg.Pool();

export async function findUserById(id) {
  return pool.query('SELECT id, name FROM users WHERE id = $1', [id]);
}
