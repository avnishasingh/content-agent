// All the settings of the content team in one place.

// Which model each agent uses. Rate limits on the free plan are counted per model,
// so spreading the agents over two models makes "rate limit" waits shorter.
// If you get a "model not found" error, change the names here.
export const MODELS = {
  planner: "openai/gpt-oss-20b",
  researcher: "openai/gpt-oss-120b",
  writer: "openai/gpt-oss-120b",
  reviewer: "openai/gpt-oss-20b",
};

// How much each agent "thinks" before answering. Lower is faster and uses fewer tokens.
export const EFFORT = {
  planner: "low",
  researcher: "low",
  writer: "medium",
  reviewer: "low",
};

// Which tools each agent is allowed to use. Anything else is blocked and logged.
export const ROLE_TOOLS = {
  planner: [],
  researcher: ["web_search"],
  writer: [],
  reviewer: [],
};

export const LIMITS = {
  researcherSteps: 5, // model calls the researcher may make
  maxSearches: 4, // web searches per run
  maxCostUsd: 0.15, // estimated cost per run
};

// Estimated prices, only used for the cost number and the cost cap. Check the pricing pages.
// On the free plans you pay nothing.
export const PRICING = {
  llmInPerMillion: 0.15,
  llmOutPerMillion: 0.6,
  searchPerCredit: 0.008,
};
