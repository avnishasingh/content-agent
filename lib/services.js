// The two outside services the agents use: the model (Groq) and web search (Tavily).
// They are passed into the pipeline as "deps", so tests can replace them with fakes.

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Calls the model. Waits and retries on free-tier rate limits (429) and bad tool calls.
export async function groqLlm({ model, messages, tools, effort }) {
  const started = Date.now();
  let reasoning = effort;
  for (let attempt = 0; attempt < 5; attempt++) {
    const body = { model, messages };
    if (reasoning) body.reasoning_effort = reasoning;
    if (tools && tools.length) {
      body.tools = tools;
      body.tool_choice = "auto";
    }
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      },
      body: JSON.stringify(body),
    });
    if (res.status === 429) {
      const wait = Number(res.headers.get("retry-after")) || 15;
      await sleep(Math.min(wait, 40) * 1000);
      continue;
    }
    if (!res.ok) {
      const err = await res.text();
      if (err.includes("tool_use_failed")) continue;
      if (reasoning && err.includes("reasoning_effort")) {
        reasoning = null; // this model does not support it, try again without
        continue;
      }
      throw new Error(err.slice(0, 400));
    }
    const data = await res.json();
    return {
      message: data.choices[0].message,
      usage: data.usage || {},
      seconds: (Date.now() - started) / 1000,
    };
  }
  throw new Error("The model is busy (rate limit). Wait a minute and try again.");
}

export async function tavilySearch(query) {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
    },
    body: JSON.stringify({ query, search_depth: "basic", max_results: 4 }),
  });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  return (await res.json()).results || [];
}
