import type { ModelEdit } from './gector.ts';
import type { Model } from './model.ts';
import type { Chunk } from './text.ts';

const CACHE_SIZE = 2_000;
const BATCH = 5;

export type Correct = (text: string) => Promise<ModelEdit[]>;

export class DeepChecker {
  private readonly cache = new Map<string, ModelEdit[]>();

  constructor(private readonly correct: Correct) {}

  lookup = (sentence: string): ModelEdit[] | undefined => this.cache.get(sentence);

  async check(unchecked: Chunk[], near: number, signal: AbortSignal): Promise<void> {
    const nearest = unchecked.toSorted((a, b) => Math.abs(a.start - near) - Math.abs(b.start - near));
    for (const text of [...new Set(nearest.map((sentence) => sentence.text))].slice(0, BATCH)) {
      if (signal.aborted) return;
      if (this.cache.has(text)) continue;
      this.cache.set(text, await this.correct(text));
      const oldest = this.cache.keys().next().value;
      if (this.cache.size > CACHE_SIZE && oldest !== undefined) this.cache.delete(oldest);
      await new Promise((resolve) => setTimeout(resolve));
    }
  }
}

export class ModelRunner {
  private model: Promise<Model> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly load: () => Promise<Model>) {}

  correct = (text: string): Promise<ModelEdit[]> => this.use((model) => model.correct(text));

  prepare(): Promise<void> {
    return this.use(() => Promise.resolve());
  }

  private use<T>(job: (model: Model) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      try {
        this.model ??= this.load();
        return await job(await this.model);
      } catch (error) {
        await this.release();
        throw error;
      }
    });
  }

  close(): Promise<void> {
    return this.enqueue(() => this.release());
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async release(): Promise<void> {
    const model = await this.model?.catch(() => null);
    this.model = null;
    try {
      await model?.release();
    } catch (error) {
      console.error('virgül could not release the grammar model', error);
    }
  }
}
