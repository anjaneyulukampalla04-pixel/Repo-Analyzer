import { alpha } from './moduleA.js';
import { one } from './cycle3/one.js';

export function boot() {
  return [alpha(), one()];
}
