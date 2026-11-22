// Reads and checks every setting from the environment in one place, so a bad value
// fails at startup with a clear message instead of misbehaving later.

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export interface LLMConfig {
  /** Which AI service writes the summaries. */
  provider: string;
  /** Undefined lets the service's SDK read its own key variable. */
  apiKey?: string;
  model: string;
  effort: Effort;
}

export interface AppConfig {
  llm: LLMConfig;
  /** Chunk summaries run at once, per review. */
  llmConcurrency: number;
  /** PRs reviewed at once. */
  reviewConcurrency: number;
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = env[name];
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a whole number of 1 or more; got "${value}".`);
  return n;
}

function oneOf<T extends string>(env: NodeJS.ProcessEnv, name: string, allowed: readonly T[], fallback: T): T {
  const value = env[name] || fallback;
  if (!allowed.includes(value as T)) throw new Error(`${name} must be one of ${allowed.join(", ")}; got "${value}".`);
  return value as T;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    llm: {
      provider: env.LLM_PROVIDER || "anthropic",
      apiKey: env.ANTHROPIC_API_KEY || undefined,
      model: env.LLM_MODEL || "claude-haiku-5-5",
      effort: oneOf(env, "LLM_EFFORT", EFFORTS, "medium"),
    },
    llmConcurrency: positiveInt(env, "LLM_CONCURRENCY", 4),
    reviewConcurrency: positiveInt(env, "REVIEW_CONCURRENCY", 2),
  };
}
