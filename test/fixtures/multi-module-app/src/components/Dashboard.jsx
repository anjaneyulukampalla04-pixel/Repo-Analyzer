import { createOrder } from '../services/orderService.js';

export function Dashboard() {
  return { onSubmit: (payload) => createOrder(payload) };
}
