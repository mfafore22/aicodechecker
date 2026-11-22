// The Probot app: listens for pull request events and queues a review for each one.
// The handler returns right away; the review runs in the background.

import type { ApplicationFunction, Probot } from "probot";
import { loadConfig } from "./config.js";
import { createLLMProvider, type LLMProvider } from "./llm/index.js";
import { runReview } from "./pipeline.js";
import { ReviewQueue } from "./queue.js";

/** New PRs, reopened PRs and new pushes. Draft PRs are reviewed too. */
export const REVIEW_EVENTS = [
  "pull_request.opened",
  "pull_request.reopened",
  "pull_request.synchronize",
] as const;

export interface AppOptions {
  llm?: LLMProvider;
  queue?: ReviewQueue;
  review?: typeof runReview;
  env?: NodeJS.ProcessEnv;
}

export function createApp(options: AppOptions = {}): ApplicationFunction {
  return (app: Probot) => {
    const config = loadConfig(options.env);
    const llm = options.llm ?? createLLMProvider(config.llm);
    const review = options.review ?? runReview;
    const concurrency = config.llmConcurrency;
    const queue = options.queue ?? new ReviewQueue(app.log, config.reviewConcurrency);

    app.on([...REVIEW_EVENTS], async (context) => {
      const { pull_request: pr, repository } = context.payload;
      const job = {
        owner: repository.owner.login,
        repo: repository.name,
        pullNumber: pr.number,
        headSha: pr.head.sha,
      };
      const key = `${job.owner}/${job.repo}#${job.pullNumber}`;
      const log = context.log.child({ pr: key, sha: job.headSha.slice(0, 7) });
      log.info({ event: `${context.name}.${context.payload.action}` }, "Queued review");
      queue.enqueue(key, () => review({ octokit: context.octokit, llm, log, concurrency }, job));
    });
  };
}

export default createApp();
