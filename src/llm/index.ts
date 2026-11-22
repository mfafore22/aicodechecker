// Picks the AI service from the settings. To add a service, implement LLMProvider
// in its own file and add a case here.

import type { LLMConfig } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import type { LLMProvider } from "./provider.js";

export function createLLMProvider(config: LLMConfig): LLMProvider {
  switch (config.provider) {
    case "anthropic":
      return new AnthropicProvider({ apiKey: config.apiKey, model: config.model, effort: config.effort });
    default:
      throw new Error(`Unknown LLM_PROVIDER "${config.provider}". Supported: anthropic.`);
  }
}

export type { LLMProvider } from "./provider.js";
export { SummaryRefusedError } from "./provider.js";
