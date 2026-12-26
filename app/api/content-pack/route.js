import { runPipeline } from "../../../lib/pipeline.js";
import { groqLlm, tavilySearch } from "../../../lib/services.js";
import { savePack, packToMarkdown } from "../../../lib/pack.js";

// Streams one JSON object per line: {type:"log"}, then {type:"result"} (or {type:"error"}).
// This lets the page show every step and tool call while the agents are still working.
export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  const brand = String(body.brand || "").trim().slice(0, 80);
  const focus = String(body.focus || "").trim().slice(0, 120);
  if (!brand) return Response.json({ error: "Enter a brand name." }, { status: 400 });
  if (!process.env.GROQ_API_KEY || !process.env.TAVILY_API_KEY) {
    return Response.json(
      { error: "Missing GROQ_API_KEY or TAVILY_API_KEY. Add both to the .env.local file and restart the app." },
      { status: 500 }
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
      try {
        const result = await runPipeline(
          { brand, focus },
          { llm: groqLlm, search: tavilySearch },
          (entry) => send({ type: "log", entry })
        );
        const saved = await savePack(result);
        send({ type: "result", result, saved, markdown: packToMarkdown(result) });
      } catch (e) {
        send({ type: "error", message: e.message });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" },
  });
}
