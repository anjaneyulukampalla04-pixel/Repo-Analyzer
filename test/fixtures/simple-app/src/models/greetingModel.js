export class Greeting {
  constructor(target) {
    this.target = target;
  }

  format() {
    return `Hello, ${this.target}`;
  }
}
