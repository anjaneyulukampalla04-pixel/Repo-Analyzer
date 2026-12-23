import { Greeting } from '../models/greetingModel.js';

export function buildGreeting(target) {
  return new Greeting(target).format();
}
