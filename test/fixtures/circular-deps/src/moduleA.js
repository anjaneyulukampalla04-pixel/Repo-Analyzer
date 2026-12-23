import { beta } from './moduleB.js';

export function alpha() {
  return `A->${typeof beta}`;
}
