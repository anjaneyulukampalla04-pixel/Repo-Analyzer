import { fetchDashboard } from '../api/client.js';

export function AppView() {
  return fetchDashboard();
}
