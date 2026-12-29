import { isRelaxed, mask, merge, runs, type Checker, type Lang, type Suggestion } from "@arabiccheck/core";
import type { CheckMessage, DeepResultMessage, FromWorker, InitMessage, ResultMessage, ToWorker } from "./protocol.js";

/** How to load each language's checker, given the init message's folders. */
export type CheckerLoaders = Readonly<Record<Lang, (init: InitMessage) => Promise<Checker>>>;

export interface Handler {
  /** Handles one message. Resolves when the work it started has finished. */
  handle(message: ToWorker): Promise<void>;
}

const LANGS: readonly Lang[] = ["ar", "en"];

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Both packages name the failing file: "tinyfix couldn't load words.txt from …". */
const fileOf = (message: string): { file?: string } => {
  const match = /\bload (\S+) from\b/.exec(message);
  return match?.[1] === undefined ? {} : { file: match[1] };
};

/**
 * The suggestions a check keeps before merging: in relaxed, none that changes nothing but forms on the relaxed list
 * (spec Story 6, AgDR-0028). Dropped before `merge`, so a dropped one never knocks out an overlapping one.
 */
const kept = (request: CheckMessage, found: readonly Suggestion[]): readonly Suggestion[] =>
  request.mode === "relaxed" ? found.filter((s) => !isRelaxed(s.typed, s.replacement)) : found;

/** A language's checker that ran on the text, and what its fast check found there. */
interface Checked {
  readonly lang: Lang;
  readonly checker: Checker;
  readonly found: readonly Suggestion[];
}

/** One check request's work, waiting in a queue. Settling it settles the `handle()` call that queued it. */
interface Job {
  readonly request: CheckMessage;
  readonly session: string;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

/** The deep half of a check, queued once its fast result is posted. */
interface DeepJob extends Job {
  /** Every language's fast suggestions. */
  readonly found: readonly Suggestion[];
  readonly deeper: readonly Checked[];
}

/**
 * The worker's logic, separate from the worker global so it can be tested directly.
 *
 * - `init` loads each language independently. A failed load posts `load-error` and
 *   leaves that language unchecked; the other still works. A deep check whose own files
 *   fail posts `load-error` with `part: "deep"` and is not asked again (AgDR-0023).
 * - `check` belongs to a session (`""` without one). Only the newest version of each
 *   session matters: an older check of the same session is skipped, or posts nothing if
 *   it was running, and its deep check stops. Other sessions are not affected.
 * - Work runs one job at a time, in this order (AgDR-0018): foreground fast checks,
 *   foreground deep checks, then background fast and deep checks, which run only when no
 *   foreground work waits. A running deep check gives way when work ahead of it in that
 *   order arrives (a foreground deep check yields only to a foreground fast check) and
 *   goes back to the head of its queue, unless its session has moved on.
 * - `close` drops a session's queued work and its newest version.
 * - Each checker sees only its own language (`mask`), so its offsets are the
 *   original text's; results are merged with `merge`.
 * - After `result`, a checker with a deep check runs it (AgDR-0016) and `deep-result`
 *   follows with every suggestion.
 */
export function createHandler(
  loaders: CheckerLoaders,
  post: (message: FromWorker) => void,
  now: () => number = () => performance.now(),
): Handler {
  let checkers: ReadonlyMap<Lang, Promise<Checker | undefined>> | undefined;
  /** The newest version seen per session. A session missing here was closed. */
  const latest = new Map<string, number>();
  /** Languages whose deep check's files failed to load. */
  const deepOff = new Set<Lang>();
  const foregroundFast: Job[] = [];
  const foregroundDeep: DeepJob[] = [];
  const backgroundFast: Job[] = [];
  const backgroundDeep: DeepJob[] = [];
  let running = false;

  const isStale = (job: Job): boolean => {
    const newest = latest.get(job.session);
    return newest === undefined || job.request.version < newest;
  };
  const hasLive = (queue: readonly Job[]): boolean => queue.some((job) => !isStale(job));
  const sessionOf = (request: CheckMessage): { session?: string } =>
    request.session === undefined ? {} : { session: request.session };

  function load(lang: Lang, init: InitMessage): Promise<Checker | undefined> {
    const started = now();
    // Through a promise, so a loader that throws synchronously (a malformed URL) is a
    // load-error for that language too, not an escape that skips both.
    return Promise.resolve()
      .then(() => loaders[lang](init))
      .then(
        (checker) => {
          post({ type: "ready", lang, loadMs: now() - started });
          checker.deepReady?.catch((error: unknown) => {
            deepOff.add(lang);
            const message = messageOf(error);
            post({ type: "load-error", lang, part: "deep", ...fileOf(message), message });
          });
          return checker;
        },
        (error: unknown) => {
          const message = messageOf(error);
          post({ type: "load-error", lang, ...fileOf(message), message });
          return undefined;
        },
      );
  }

  /** The next job that still matters, in the order the doc comment above gives. Stale jobs are settled and skipped. */
  function next(): { job: Job; deep: false } | { job: DeepJob; deep: true } | undefined {
    const queues = [
      [foregroundFast, false],
      [foregroundDeep, true],
      [backgroundFast, false],
      [backgroundDeep, true],
    ] as const;
    for (const [queue, deep] of queues) {
      for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
        if (isStale(job)) {
          job.resolve();
          continue;
        }
        return deep ? { job: job as DeepJob, deep: true } : { job, deep: false };
      }
    }
    return undefined;
  }

  async function pump(): Promise<void> {
    if (running) return;
    running = true;
    try {
      for (let item = next(); item !== undefined; item = next()) {
        try {
          if (item.deep) await deep(item.job);
          else await fast(item.job);
        } catch (error) {
          // A job that fails unexpectedly rejects its own handle() call (serve logs it), but
          // must not stop the jobs queued after it.
          item.job.reject(error);
        }
      }
    } finally {
      running = false;
    }
  }

  async function fast(job: Job): Promise<void> {
    const { request } = job;
    const started = now();
    const errors: { lang: Lang; message: string }[] = [];
    const byLang: Partial<Record<Lang, number>> = {};
    const found: Suggestion[] = [];
    const checked: Checked[] = [];

    if (checkers === undefined) {
      for (const lang of LANGS) errors.push({ lang, message: "the worker has not been initialised" });
    } else {
      const present = new Set(runs(request.text).map((run) => run.lang));
      for (const lang of LANGS) {
        if (!present.has(lang)) continue;
        const checker = await checkers.get(lang);
        if (checker === undefined) continue; // its load failure was already reported
        const t = now();
        try {
          const own = await checker.check(mask(request.text, lang));
          found.push(...own);
          checked.push({ lang, checker, found: own });
        } catch (error) {
          errors.push({ lang, message: messageOf(error) });
        }
        byLang[lang] = now() - t;
      }
    }

    if (isStale(job)) return job.resolve(); // a newer request of this session arrived while this one ran
    let suggestions: readonly Suggestion[] = [];
    try {
      suggestions = merge(request.text, kept(request, found), new Set(request.ignored ?? []));
    } catch (error) {
      // Still answer, so the page's check doesn't wait for a reply that never comes.
      for (const lang of LANGS) errors.push({ lang, message: `merging suggestions failed: ${messageOf(error)}` });
    }
    const deeper = checked.filter(({ lang, checker }) => checker.deepCheck !== undefined && !deepOff.has(lang));
    const result: ResultMessage = {
      type: "result",
      version: request.version,
      ...sessionOf(request),
      suggestions,
      timings: { totalMs: now() - started, byLang },
      errors,
      ...(deeper.length > 0 ? { deepPending: true } : {}),
    };
    post(result); // if posting itself fails, nothing can be sent; serve() logs it
    if (deeper.length === 0) return job.resolve();
    (request.background === true ? backgroundDeep : foregroundDeep).push({ ...job, found, deeper });
  }

  /** The deep checks of the languages that have one, then `deep-result` with every suggestion merged. */
  async function deep(job: DeepJob): Promise<void> {
    const { request, deeper } = job;
    const queue = request.background === true ? backgroundDeep : foregroundDeep;
    const outranked = (): boolean =>
      hasLive(foregroundFast) || (request.background === true && (hasLive(foregroundDeep) || hasLive(backgroundFast)));
    const stop = (): boolean => isStale(job) || outranked();
    const started = now();
    const errors: { lang: Lang; message: string }[] = [];
    const byLang: Partial<Record<Lang, number>> = {};
    let all = job.found;
    /** A language's deep check was stopped before it finished. */
    let cut = false;
    for (const { lang, checker, found: own } of deeper) {
      const run = checker.deepCheck;
      if (run === undefined) continue;
      if (stop()) {
        cut = true;
        break;
      }
      const t = now();
      try {
        const more = await run.call(checker, mask(request.text, lang), own, stop);
        if (more === undefined) {
          cut = true; // stopped by newer or higher work
          break;
        }
        // The deep check answers with its language's full list, in the place of the fast one.
        all = [...all.filter((s) => !own.includes(s)), ...more];
      } catch (error) {
        errors.push({ lang, message: messageOf(error) });
      }
      byLang[lang] = now() - t;
    }
    if (isStale(job)) return job.resolve();
    if (cut) {
      queue.unshift(job); // runs again, from the start, once the work ahead of it is done
      return;
    }
    let suggestions: readonly Suggestion[] = [];
    try {
      suggestions = merge(request.text, kept(request, all), new Set(request.ignored ?? []));
    } catch (error) {
      for (const { lang } of deeper) errors.push({ lang, message: `merging suggestions failed: ${messageOf(error)}` });
    }
    const result: DeepResultMessage = {
      type: "deep-result",
      version: request.version,
      ...sessionOf(request),
      suggestions,
      timings: { totalMs: now() - started, byLang },
      errors,
    };
    post(result);
    job.resolve();
  }

  /** Drops a session's queued work, settling each handle() call that queued it. */
  function close(session: string): void {
    latest.delete(session);
    for (const queue of [foregroundFast, foregroundDeep, backgroundFast, backgroundDeep] as Job[][]) {
      for (let i = queue.length - 1; i >= 0; i--) {
        const job = queue[i]!;
        if (job.session !== session) continue;
        queue.splice(i, 1);
        job.resolve();
      }
    }
  }

  return {
    handle(message) {
      if (message.type === "init") {
        // One init per worker: its folders are fixed for the worker's life.
        if (checkers !== undefined) return Promise.resolve();
        const loading = new Map(LANGS.map((lang) => [lang, load(lang, message)] as const));
        checkers = loading;
        return Promise.all(loading.values()).then(() => undefined);
      }
      if (message.type === "close") {
        close(message.session);
        return Promise.resolve();
      }
      const session = message.session ?? "";
      latest.set(session, Math.max(latest.get(session) ?? Number.NEGATIVE_INFINITY, message.version));
      return new Promise<void>((resolve, reject) => {
        (message.background === true ? backgroundFast : foregroundFast).push({ request: message, session, resolve, reject });
        // In a later task, as before, so messages sent together are all queued before the first runs.
        void Promise.resolve().then(pump);
      });
    },
  };
}
