import { HealthStatusModel } from '../models/statusModel.js';

/**
 * Compute application health summary using environment configuration.
 * @param {string} requestId
 * @returns {Promise<object>}
 */
export async function computeHealthReport(requestId) {
  const region = process.env.APP_REGION || 'us-central1';
  const model = new HealthStatusModel({ ok: true, region, requestId });
  return model.toJSON();
}
