import { getSummary } from '../services/summaryService.js';

export function registerSummaryRoutes(app) {
  app.get('/api/summary', (req, res) => res.json(getSummary()));
}
