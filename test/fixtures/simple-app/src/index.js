import { buildGreeting } from './services/greeterService.js';

export function main(name) {
  return buildGreeting(name);
}

if (process.argv[1]?.endsWith('index.js')) {
  console.log(main('world'));
}
