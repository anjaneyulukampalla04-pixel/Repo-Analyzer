import { missingHelper } from './doesNotExist.js';

export async function loadDynamic(pluginName) {
  const mod = await import(pluginName);
  return { missingHelper, mod };
}
