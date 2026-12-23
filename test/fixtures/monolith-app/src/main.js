import { registerRoutes } from './controllers/userController.js';

export function startMonolith(app) {
  registerRoutes(app);
  app.listen(8080);
}
