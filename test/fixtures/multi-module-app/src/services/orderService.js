import { OrderModel } from '../models/orderModel.js';
import { chargeCustomer } from './paymentService.js';
import { queryOrders, insertOrder } from '../db/postgresClient.js';

export async function listOrders() {
  return queryOrders();
}

export async function createOrder(payload) {
  const order = new OrderModel(payload);
  await chargeCustomer(order.amount);
  return insertOrder(order);
}
