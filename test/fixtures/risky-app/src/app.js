import { handleOrderRequest } from './controllers/badController.js';

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

export function boot(app) {
  app.post('/orders', handleOrderRequest);
  app.listen(4000);
}
