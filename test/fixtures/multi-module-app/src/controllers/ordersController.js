import { createOrder, listOrders } from '../services/orderService.js';

export function registerOrderRoutes(router) {
  router.get('/orders', async (req, res) => {
    const items = await listOrders();
    res.json(items);
  });

  router.post('/orders', async (req, res) => {
    const created = await createOrder(req.body);
    res.json(created);
  });
}
