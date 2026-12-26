import process from "node:process";
import { createInterface, type Interface } from "node:readline";

export interface Prompter {
  question(text: string): Promise<string | null>;
}

export class Prompt implements Prompter {
  private readonly rl: Interface;
  private readonly output: NodeJS.WritableStream;
  private readonly queue: string[] = [];
  private readonly waiters: Array<(line: string | null) => void> = [];
  private ended = false;

  constructor(
    input: NodeJS.ReadableStream = process.stdin,
    output: NodeJS.WritableStream = process.stderr,
  ) {
    this.output = output;
    this.rl = createInterface({ input, terminal: false });
    this.rl.on("line", (line) => {
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(line);
      } else {
        this.queue.push(line);
      }
    });
    this.rl.on("close", () => {
      this.ended = true;
      while (this.waiters.length > 0) {
        this.waiters.shift()?.(null);
      }
    });
  }

  question(text: string): Promise<string | null> {
    this.output.write(text);
    if (this.queue.length > 0) {
      return Promise.resolve(this.queue.shift() ?? null);
    }
    if (this.ended) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      this.waiters.push(resolve);
    });
  }

  close(): void {
    this.rl.close();
  }
}

export function isAffirmative(answer: string | null): boolean {
  if (answer === null) {
    return false;
  }
  const normalized = answer.trim().toLowerCase();
  return normalized === "y" || normalized === "yes";
}
