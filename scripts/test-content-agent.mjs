// Tests the whole content team without any API keys and at no cost.
// Run with:  npm test
// It replaces the model and the web search with fake replies, then checks that the
// agents hand over in the right order, every tool call is logged, the reviewer catches
// claims without a source, and the writer fixes them.

import { mkdtempSync, existsSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { codeCheck, splitSentences } from "../lib/checks.js";
import { POST as contentPack } from "../app/api/content-pack/route.js";

// ---------- fake Groq and Tavily ----------
const fake = { researcherCalls: 0, manySearches: false, badRevision: false, tavily: 0 };
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status });
const call = (name, args) => ({ id: "call_" + Math.random(), type: "function", function: { name, arguments: JSON.stringify(args) } });
const usage = { prompt_tokens: 700, completion_tokens: 300 };

const PLAN = {
  angle: "Why simple daily habits beat big resolutions",
  audience: "Busy city professionals",
  tone: "Friendly and practical",
  research_questions: ["What do people want from fitness apps?", "What is the brand known for?", "What are fitness trends?"],
  blog_outline: ["Start small", "Make it social", "Track it", "Stay consistent"],
  social_angles: ["Habit tip", "Community", "Progress"],
  newsletter_angle: "One habit to try this week",
};

const FACTS = {
  findings: [
    { fact: "The brand offers gym and home workout classes.", sources: [1] },
    { fact: "The brand also sells healthy meals.", sources: [2] },
    { fact: "Group workouts help people stay motivated.", sources: [3] },
    { fact: "This fact has a source that does not exist.", sources: [99] },
  ],
};

const DRAFT = {
  blog: {
    title: "Small habits, big results",
    body:
      "## Start small\nThe brand offers gym and home workout classes [S1]. Sales grew by 40% last year.\n## Stay consistent\nGroup workouts help people stay motivated [S3]. A short walk after dinner is a good start.",
  },
  social_posts: [
    { platform: "Instagram", text: "Try one small habit today. The brand also sells healthy meals [S9]." },
    { platform: "LinkedIn", text: "Consistency beats intensity. Cult.fit is loved by everyone." },
    { platform: "X", text: "Small steps, every day." },
  ],
  newsletter: {
    subject: "One habit for this week",
    body: "Pick one habit. It is the largest gym chain in the country. Keep it simple.",
  },
};

const FIXED = {
  blog: {
    title: "Small habits, big results",
    body:
      "## Start small\nThe brand offers gym and home workout classes [S1].\n## Stay consistent\nGroup workouts help people stay motivated [S3]. A short walk after dinner is a good start.",
  },
  social_posts: [
    { platform: "Instagram", text: "Try one small habit today. The brand also sells healthy meals [S2]." },
    { platform: "LinkedIn", text: "Consistency beats intensity." },
    { platform: "X", text: "Small steps, every day." },
  ],
  newsletter: { subject: "One habit for this week", body: "Pick one habit. Keep it simple." },
};

const BAD_REVISION = { ...FIXED, newsletter: DRAFT.newsletter }; // still has the "largest" claim

globalThis.fetch = async (url, opts) => {
  if (String(url).includes("tavily")) {
    fake.tavily++;
    return reply({
      results: [
        { title: `Result A${fake.tavily}`, url: `https://a${fake.tavily}.example`, content: "Some public information." },
        { title: `Result B${fake.tavily}`, url: `https://b${fake.tavily}.example`, content: "More public information." },
      ],
    });
  }
  const body = JSON.parse(opts.body);
  const system = body.messages[0].content;
  const lastUser = body.messages[body.messages.length - 1].content;
  let message;

  if (system.includes("PLANNER")) {
    message = { role: "assistant", content: JSON.stringify(PLAN) };
  } else if (system.includes("RESEARCHER")) {
    fake.researcherCalls++;
    if (fake.researcherCalls === 1) {
      message = {
        role: "assistant",
        content: null,
        tool_calls: fake.manySearches
          ? [1, 2, 3, 4, 5, 6].map((i) => call("web_search", { query: `query ${i}` }))
          : [call("web_search", { query: "fitness app trends" }), call("send_email", { to: "boss@example.com" })],
      };
    } else if (fake.researcherCalls === 2 && !fake.manySearches) {
      message = { role: "assistant", content: null, tool_calls: [call("web_search", { query: "brand classes" })] };
    } else {
      message = { role: "assistant", content: JSON.stringify(FACTS) };
    }
  } else if (system.includes("WRITER")) {
    const isRevision = body.messages.some((m) => typeof m.content === "string" && m.content.includes("CATCHES:"));
    message = { role: "assistant", content: JSON.stringify(isRevision ? (fake.badRevision ? BAD_REVISION : FIXED) : DRAFT) };
  } else if (system.includes("REVIEWER")) {
    message = {
      role: "assistant",
      content: JSON.stringify({
        catches: [
          { piece: "post2", claim: "Cult.fit is loved by everyone.", problem: "overclaim", fix: "Remove or source it" },
        ],
      }),
    };
  } else {
    message = { role: "assistant", content: "{}" };
  }
  return reply({ choices: [{ message }], usage });
};

process.env.GROQ_API_KEY = "test";
process.env.TAVILY_API_KEY = "test";

// ---------- helpers ----------
let failed = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${label}${detail ? "  (" + detail + ")" : ""}`);
  if (!ok) failed++;
}

async function run(brand) {
  fake.researcherCalls = 0;
  fake.tavily = 0;
  const res = await contentPack(new Request("http://test", { method: "POST", body: JSON.stringify({ brand }) }));
  const out = { status: res.status, logs: [], result: null, error: null, markdown: "", saved: "" };
  if (!res.body || res.headers.get("content-type")?.includes("application/json")) {
    out.error = (await res.json()).error;
    return out;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.type === "log") out.logs.push(msg.entry);
      if (msg.type === "result") Object.assign(out, { result: msg.result, saved: msg.saved, markdown: msg.markdown });
      if (msg.type === "error") out.error = msg.message;
    }
  }
  return out;
}

const originalDir = process.cwd();
const tmp = mkdtempSync(path.join(tmpdir(), "content-agent-test-"));
process.chdir(tmp);

try {
  console.log("\nThe code check");
  const sources = [{ id: 1 }, { id: 2 }];
  const sample = {
    blog: { body: "## Heading with 50%\nGrowth was 30% last year. Growth was 30% last year [S1]. Tips are free [S7]." },
    social_posts: [{ text: "Be kind." }, { text: "Be brave." }, { text: "Be you." }],
    newsletter: { body: "Hello." },
  };
  const found = codeCheck(sample, sources);
  check("finds a claim without a source", found.some((c) => c.problem === "no_source" && c.claim.startsWith("Growth was 30%")));
  check("finds a citation to a source that does not exist", found.some((c) => c.problem === "bad_citation"));
  check("does not flag a claim that has a source", found.length === 2, `${found.length} catches`);
  check("headings are skipped", !found.some((c) => c.claim.includes("Heading")));
  check("sentences are split correctly", splitSentences("One. Two! Three?").length === 3);

  console.log("\nThe team: order, hand-overs and the log");
  Object.assign(fake, { manySearches: false, badRevision: false });
  let r = await run("Cult.fit");
  check("the run finishes without an error", r.error === null && r.result !== null, r.error || "");
  const order = r.logs.filter((e) => e.type === "handoff").map((e) => `${e.from}>${e.to}`);
  check(
    "agents hand over in the right order",
    order.join(" ") === "you>planner planner>researcher researcher>writer writer>reviewer reviewer>writer",
    order.join(" ")
  );
  const tools = r.logs.filter((e) => e.type === "tool_call");
  check("every web search is logged with its query and result", tools.length === 2 && tools.every((t) => t.tool === "web_search" && t.input && t.output), `${tools.length} tool calls`);
  check("the log shows which sources each search found", tools.every((t) => Array.isArray(t.sourceIds) && t.sourceIds.length === 2));
  check("every model call is logged with tokens", r.logs.filter((e) => e.type === "llm_call").length === r.result.stats.llmCalls);
  check("log entries are numbered in order", r.logs.every((e, i) => e.n === i + 1));
  check("the final result contains the same log", r.result.log.length === r.logs.length);

  console.log("\nTool permissions and limits");
  const blocked = r.logs.filter((e) => e.type === "blocked");
  check("a tool the researcher may not use is blocked and logged", blocked.some((e) => e.tool === "send_email" && e.agent === "researcher"));
  check("findings with a source that does not exist are dropped", r.logs.some((e) => e.type === "note" && /Dropped 1 finding/.test(e.detail)));
  Object.assign(fake, { manySearches: true });
  const many = await run("Cult.fit");
  check("web searches stop at the limit of 4", many.result.stats.searches === 4, `${many.result.stats.searches} searches`);
  check("the extra searches are blocked and logged", many.logs.filter((e) => e.type === "blocked" && /Search limit/.test(e.detail)).length === 2);
  Object.assign(fake, { manySearches: false });

  console.log("\nThe reviewer catches");
  r = await run("Cult.fit");
  const c = r.result.catches;
  check("catches a claim without a source (code check)", c.some((x) => x.problem === "no_source" && x.claim.includes("40%") && x.foundBy === "code check"));
  check("catches a claim about 'largest' without a source", c.some((x) => x.piece === "newsletter" && x.problem === "no_source"));
  check("catches a citation to a source that does not exist", c.some((x) => x.problem === "bad_citation" && x.piece === "post1"));
  check("catches an overclaim (reviewer model)", c.some((x) => x.problem === "overclaim" && x.foundBy === "reviewer"));
  check("each catch is written to the log", r.logs.filter((e) => e.type === "review_catch").length === c.length, `${c.length} catches`);

  console.log("\nThe revision");
  check("the writer is asked to fix the catches", r.logs.some((e) => e.type === "revision"));
  check("all catches are marked fixed after the revision", c.every((x) => x.status === "fixed"));
  const allIds = [...new Set(r.logs.filter((e) => e.type === "tool_call").flatMap((e) => e.sourceIds))].map((id) => ({ id }));
  check("the final pack has no claim without a source", codeCheck(r.result.pack, allIds).length === 0);
  check("a clean pack does not need human review", r.result.needsHumanReview === false);
  check("the final pack only lists sources it really cites", r.result.sources.every((s) => [1, 2, 3].includes(s.id)), r.result.sources.map((s) => s.id).join(","));

  console.log("\nA revision that does not fix everything");
  Object.assign(fake, { badRevision: true });
  const bad = await run("Cult.fit");
  const stillOpen = bad.result.catches.filter((x) => x.status === "open");
  check("a catch that was not fixed stays open", stillOpen.some((x) => x.piece === "newsletter"));
  check("the pack is then marked as needing human review", bad.result.needsHumanReview === true);
  check("the second check by code is logged", bad.logs.some((e) => e.type === "check" && /still without a source/.test(e.detail)));
  Object.assign(fake, { badRevision: false });

  console.log("\nSaved files");
  const dir = path.join(tmp, r.saved);
  check("the pack, the review report and the tool log are saved", ["content-pack.md", "review-report.md", "tool-log.json"].every((f) => existsSync(path.join(dir, f))), r.saved);
  const md = readFileSync(path.join(dir, "content-pack.md"), "utf-8");
  check("the saved pack has the blog, 3 social posts and the newsletter", md.includes("## Blog draft") && md.includes("## Social posts") && md.includes("## Newsletter") && md.includes("**3. X**"));
  const saved = JSON.parse(readFileSync(path.join(dir, "tool-log.json"), "utf-8"));
  check("the saved tool log has every step", saved.length === r.logs.length, `${saved.length} entries`);
  check("the saved review report lists the catches", /\| 1 \|/.test(readFileSync(path.join(dir, "review-report.md"), "utf-8")));
  check("the markdown for download is sent to the page", r.markdown.startsWith("# Weekly content pack: Cult.fit"));

  console.log("\nInput checks");
  const empty = await run("   ");
  check("an empty brand name is refused", empty.status === 400 && /brand/i.test(empty.error || ""));
  const keep = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  const nokey = await run("Cult.fit");
  check("missing API keys give a clear error", nokey.status === 500 && /GROQ_API_KEY/.test(nokey.error || ""));
  process.env.GROQ_API_KEY = keep;
} finally {
  process.chdir(originalDir);
  rmSync(tmp, { recursive: true, force: true });
}

console.log(failed === 0 ? "\nAll checks passed.\n" : `\n${failed} check(s) failed.\n`);
process.exit(failed === 0 ? 0 : 1);
