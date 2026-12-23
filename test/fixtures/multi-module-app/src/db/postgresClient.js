import pg from 'pg';

const pool = new pg.Pool();

export async function queryOrders() {
  return pool.query('SELECT * FROM orders');
}

export async function insertOrder(order) {
  return pool.query('INSERT INTO orders (id, amount) VALUES ($1, $2)', [order.id, order.amount]);
}
