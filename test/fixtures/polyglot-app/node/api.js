import { formatPayload } from './formatter.js';

export async function callWorker(input) {
  const data = formatPayload(input);
  return fetch('http://localhost:5001/infer', { method: 'POST', body: JSON.stringify(data) });
}
