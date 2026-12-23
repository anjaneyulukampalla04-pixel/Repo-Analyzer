import { computeHealthReport } from '../services/healthService.js';

/**
 * Handle HTTP health check requests.
 * @param {object} req
 * @param {object} res
 */
export async function getHealthStatus(req, res) {
  try {
    const report = await computeHealthReport(req.requestId);
    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
