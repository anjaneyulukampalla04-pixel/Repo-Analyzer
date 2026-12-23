import { getHealthStatus } from './controllers/healthController.js';

/**
 * Bootstrap the clean application.
 * @param {object} router
 */
export function startApp(router) {
  router.get('/health', getHealthStatus);
}
