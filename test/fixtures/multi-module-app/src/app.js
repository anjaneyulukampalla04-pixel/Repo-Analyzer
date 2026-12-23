import { registerOrderRoutes } from './controllers/ordersController.js';

export function startServer(app) {
  registerOrderRoutes(app);
  app.listen(3000);
}
