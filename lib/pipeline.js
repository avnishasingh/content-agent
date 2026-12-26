import { MODELS, EFFORT, ROLE_TOOLS, LIMITS, PRICING } from "./config.js";
import { codeCheck, mergeCatches, normalizeReviewerCatches, citedIds, piecesOf, keyOf, splitSentences, PIECES } from "./checks.js";

const SEARCH_TOOL = {
  type: "function",
  function: {
    name: "web_search",
    description: "Search the web. Returns numbered sources like [S1] with a title, URL and snippet.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "A specific search query" } },
      required: ["query"],
    },
  },
};

// ---------------------------------------------------------------- prompts
const PLANNER = `You are the PLANNER in a four-agent content team (planner, researcher, writer, reviewer).
Plan one week of content for a brand: one blog post, three social posts and one newsletter, all built around ONE angle.
Choose an angle that public information can support (industry trends, the product category, seasonal topics). Do not plan content that needs private company data.
Reply with ONLY this JSON:
{ "angle": "<one sentence>", "audience": "<who it is for>", "tone": "<tone of voice>", "research_questions": ["<q1>", "<q2>", "<q3>"], "blog_outline": ["<heading>", "<heading>", "<heading>", "<heading>"], "social_angles": ["<post 1 idea>", "<post 2 idea>", "<post 3 idea>"], "newsletter_angle": "<one sentence>" }`;

const researcher = () => `You are the RESEARCHER in a content team. Use web_search to find facts that answer the planner's research questions. You may run at most ${LIMITS.maxSearches} searches, so make each query specific.
Rules:
- Facts must come from the search results. Paraphrase them. Never add numbers, names or dates that are not in a result.
- Each fact must list the source numbers it came from, for example 2 for [S2].
- Prefer facts about the brand and its market. Skip anything you cannot attribute to a source.
When you have 6 to 10 facts, reply with ONLY this JSON:
{ "findings": [ { "fact": "...", "sources": [1, 2] } ] }`;

const WRITER = `You are the WRITER in a content team. Write a weekly content pack for the brand, following the plan.
Hard rules:
1. Every factual claim must come from the FACTS list and end with its source marker, like [S2]. This includes numbers, rankings, "first/largest/only" claims, and statements about the brand's products or results.
2. Never invent statistics, prices, quotes, awards or dates. Do not write years.
3. Advice, opinions and how-to tips are allowed without a marker, but they must not contain numbers or superlatives presented as fact.
4. Do not mention these rules or the facts list in the text. Only use the [S#] markers.
Lengths: blog 300 to 400 words with 3 or 4 "## " headings. Three social posts, each under 60 words, one for Instagram, one for LinkedIn and one for X. Newsletter body 120 to 180 words.
Reply with ONLY this JSON:
{ "blog": { "title": "...", "body": "markdown" }, "social_posts": [ { "platform": "Instagram", "text": "..." }, { "platform": "LinkedIn", "text": "..." }, { "platform": "X", "text": "..." } ], "newsletter": { "subject": "...", "body": "..." } }`;

const REVIEWER = `You are the REVIEWER in a content team. You check a content pack against the source snippets.
For every factual claim in the pack (numbers, rankings, "first/largest/only", statements about what the brand sells or did), check that:
- it has a [S#] marker, and
- the cited source snippet really supports it.
Report each problem. Do not rewrite the content. Do not flag advice, opinions or how-to tips.
The pieces are named: blog, post1, post2, post3, newsletter.
Reply with ONLY this JSON:
{ "catches": [ { "piece": "blog", "claim": "<the exact sentence>", "problem": "no_source" | "not_supported" | "overclaim", "fix": "<short suggestion>" } ] }
If everything is supported, reply { "catches": [] }.`;

// ---------------------------------------------------------------- helpers
export function parseJson(text) {
  const s = String(text || "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a === -1 || b <= a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch {
    return null;
  }
}

function validPack(p) {
  return (
    p &&
    typeof p.blog?.title === "string" &&
    typeof p.blog?.body === "string" &&
    Array.isArray(p.social_posts) &&
    p.social_posts.length >= 3 &&
    p.social_posts.slice(0, 3).every((x) => typeof x?.text === "string") &&
    typeof p.newsletter?.subject === "string" &&
    typeof p.newsletter?.body === "string"
  );
}

const cleanPack = (p) => ({
  blog: { title: p.blog.title, body: p.blog.body },
  social_posts: p.social_posts.slice(0, 3).map((x, i) => ({
    platform: String(x.platform || ["Instagram", "LinkedIn", "X"][i]),
    text: x.text,
  })),
  newsletter: { subject: p.newsletter.subject, body: p.newsletter.body },
});

// ---------------------------------------------------------------- the pipeline
// deps.llm and deps.search are the outside services (real ones, or fakes in the tests)
// emit(entry) is called for every log entry, so the page can show them live
export async function runPipeline({ brand, focus }, deps, emit = () => {}) {
  const { llm, search } = deps;
  const started = Date.now();
  const entries = [];
  const sources = [];
  const stats = { llmCalls: 0, searches: 0, tokensIn: 0, tokensOut: 0 };

  const log = (e) => {
    const entry = { n: entries.length + 1, t: Number(((Date.now() - started) / 1000).toFixed(1)), ...e };
    entries.push(entry);
    emit(entry);
    return entry;
  };
  const cost = () =>
    (stats.tokensIn * PRICING.llmInPerMillion + stats.tokensOut * PRICING.llmOutPerMillion) / 1e6 +
    stats.searches * PRICING.searchPerCredit;

  // Every model call goes through here, so every call is counted, capped and logged
  async function ask(role, messages, tools) {
    if (cost() >= LIMITS.maxCostUsd) {
      log({ type: "blocked", agent: role, detail: "Stopped by the cost cap" });
      throw new Error("Stopped by the cost cap");
    }
    const r = await llm({ role, model: MODELS[role], messages, tools, effort: EFFORT[role] });
    const inT = Number(r.usage?.prompt_tokens) || 0;
    const outT = Number(r.usage?.completion_tokens) || 0;
    stats.llmCalls++;
    stats.tokensIn += inT;
    stats.tokensOut += outT;
    log({ type: "llm_call", agent: role, model: MODELS[role], tokensIn: inT, tokensOut: outT, seconds: Number((r.seconds || 0).toFixed(1)) });
    return r.message;
  }

  async function askJson(role, system, user) {
    const messages = [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      const msg = await ask(role, messages);
      const parsed = parseJson(msg.content);
      if (parsed) return parsed;
      log({ type: "note", agent: role, detail: "The reply was not valid JSON, asking again" });
      messages.push(msg, { role: "user", content: "That was not valid JSON. Reply again with ONLY the JSON object." });
    }
    throw new Error(`The ${role} did not return valid JSON`);
  }

  function addSource(title, url, text) {
    const existing = sources.find((s) => s.url === url);
    if (existing) return existing.id;
    const id = sources.length + 1;
    sources.push({ id, title: title || url, url, text: String(text || "").slice(0, 400) });
    return id;
  }

  // ---------- Stage 1: planner
  log({ type: "handoff", from: "you", to: "planner", detail: `Brand: ${brand}${focus ? `. Focus: ${focus}` : ""}` });
  const rawPlan = await askJson(
    "planner",
    PLANNER,
    `Brand: ${brand}\nFocus this week: ${focus || "choose a timely angle yourself"}`
  );
  const plan = {
    angle: String(rawPlan.angle || "A useful, timely topic for the brand's audience"),
    audience: String(rawPlan.audience || ""),
    tone: String(rawPlan.tone || ""),
    research_questions: (Array.isArray(rawPlan.research_questions) ? rawPlan.research_questions : []).map(String).slice(0, 3),
    blog_outline: (Array.isArray(rawPlan.blog_outline) ? rawPlan.blog_outline : []).map(String).slice(0, 5),
    social_angles: (Array.isArray(rawPlan.social_angles) ? rawPlan.social_angles : []).map(String).slice(0, 3),
    newsletter_angle: String(rawPlan.newsletter_angle || ""),
  };
  if (plan.research_questions.length === 0) plan.research_questions = [`What is ${brand} known for?`, `What are the trends in ${brand}'s market?`];
  log({ type: "plan", agent: "planner", detail: plan.angle });

  // ---------- Stage 2: researcher (the only agent with a tool)
  log({ type: "handoff", from: "planner", to: "researcher", detail: `${plan.research_questions.length} research questions` });

  async function researcherTool(call) {
    const name = call.function?.name;
    if (!ROLE_TOOLS.researcher.includes(name)) {
      log({ type: "blocked", agent: "researcher", tool: name, detail: `"${name}" is not allowed for the researcher` });
      return `Blocked: "${name}" is not allowed.`;
    }
    let args = {};
    try {
      args = JSON.parse(call.function.arguments || "{}");
    } catch {}
    const query = String(args.query || "").slice(0, 200);
    if (stats.searches >= LIMITS.maxSearches) {
      log({ type: "blocked", agent: "researcher", tool: name, detail: "Search limit reached" });
      return "Search limit reached. Reply with the findings JSON now.";
    }
    if (cost() + PRICING.searchPerCredit > LIMITS.maxCostUsd) {
      log({ type: "blocked", agent: "researcher", tool: name, detail: "This search would go over the cost cap" });
      return "Cost cap reached. Reply with the findings JSON now.";
    }
    stats.searches++;
    const t0 = Date.now();
    let results;
    try {
      results = await search(query);
    } catch (e) {
      log({ type: "tool_call", agent: "researcher", tool: name, input: query, output: `Error: ${e.message}`, seconds: Number(((Date.now() - t0) / 1000).toFixed(1)) });
      return `Search error: ${e.message}`;
    }
    const ids = results.map((r) => addSource(r.title, r.url, r.content));
    log({
      type: "tool_call",
      agent: "researcher",
      tool: name,
      input: query,
      output: `${results.length} results`,
      sourceIds: ids,
      seconds: Number(((Date.now() - t0) / 1000).toFixed(1)),
    });
    return (
      results
        .map((r, i) => `[S${ids[i]}] ${r.title} (${r.url})\n${String(r.content || "").slice(0, 350)}`)
        .join("\n\n") || "No results."
    );
  }

  const rMsgs = [
    { role: "system", content: researcher() },
    {
      role: "user",
      content: `Brand: ${brand}\nAngle: ${plan.angle}\nResearch questions:\n${plan.research_questions.map((q) => `- ${q}`).join("\n")}`,
    },
  ];
  let findings = null;
  for (let step = 0; step < LIMITS.researcherSteps && !findings; step++) {
    const last = step === LIMITS.researcherSteps - 1;
    if (last) rMsgs.push({ role: "user", content: "Stop searching. Reply now with the findings JSON." });
    const msg = await ask("researcher", rMsgs, last ? null : [SEARCH_TOOL]);
    rMsgs.push(msg);
    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      findings = parseJson(msg.content);
      if (!findings) {
        log({ type: "note", agent: "researcher", detail: "The reply was not valid JSON, asking again" });
        rMsgs.push({ role: "user", content: "Reply now with ONLY the findings JSON." });
      }
      continue;
    }
    for (const call of msg.tool_calls) {
      const result = await researcherTool(call);
      rMsgs.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }
  if (!findings) throw new Error("The researcher did not return usable findings");

  // Keep only facts that point to a real source
  const validIds = new Set(sources.map((s) => s.id));
  const rawFacts = Array.isArray(findings.findings) ? findings.findings : [];
  const facts = rawFacts
    .map((f) => ({
      fact: String(f?.fact || "").trim(),
      sources: [...new Set((Array.isArray(f?.sources) ? f.sources : []).map(Number))].filter((n) => validIds.has(n)),
    }))
    .filter((f) => f.fact && f.sources.length > 0);
  if (facts.length < rawFacts.length) {
    log({ type: "note", agent: "researcher", detail: `Dropped ${rawFacts.length - facts.length} finding(s) that had no valid source` });
  }
  if (facts.length === 0) throw new Error("The researcher found no facts with a source. Try a better-known brand.");
  log({ type: "findings", agent: "researcher", detail: `${facts.length} facts from ${new Set(facts.flatMap((f) => f.sources)).size} sources` });

  const factsText = facts.map((f) => `- ${f.fact} ${f.sources.map((i) => `[S${i}]`).join("")}`).join("\n");

  // ---------- Stage 3: writer
  log({ type: "handoff", from: "researcher", to: "writer", detail: `${facts.length} facts and the plan` });
  const writerUser = `Brand: ${brand}\nPLAN:\n${JSON.stringify(plan)}\n\nFACTS (the only facts you may state):\n${factsText}`;
  let rawPack = await askJson("writer", WRITER, writerUser);
  if (!validPack(rawPack)) {
    log({ type: "note", agent: "writer", detail: "The pack was incomplete, asking again" });
    rawPack = await askJson("writer", WRITER, writerUser + "\n\nYour last reply was incomplete. Include the blog, exactly 3 social posts and the newsletter.");
  }
  if (!validPack(rawPack)) throw new Error("The writer did not return a complete content pack");
  let pack = cleanPack(rawPack);
  log({ type: "draft", agent: "writer", detail: `Draft written: blog "${pack.blog.title}", 3 social posts, newsletter` });

  // ---------- Stage 4: reviewer (code check first, then the reviewer model)
  log({ type: "handoff", from: "writer", to: "reviewer", detail: "The draft and the sources" });
  const fromCode = codeCheck(pack, sources);
  const usedForReview = sources.filter((s) => citedIds(pack).includes(s.id) || facts.some((f) => f.sources.includes(s.id)));
  const sourceText = usedForReview.map((s) => `[S${s.id}] ${s.title}: ${s.text}`).join("\n");
  const packText = piecesOf(pack)
    .map(({ piece, text }) => `--- ${piece} ---\n${text}`)
    .join("\n\n");
  let reviewerRaw = null;
  try {
    reviewerRaw = await askJson("reviewer", REVIEWER, `SOURCES:\n${sourceText}\n\nCONTENT PACK:\n${packText}`);
  } catch (e) {
    log({ type: "note", agent: "reviewer", detail: `The reviewer model failed (${e.message}). Only the code check was used.` });
  }
  const fromModel = normalizeReviewerCatches(reviewerRaw);
  let catches = mergeCatches(fromCode, fromModel);
  for (const c of catches) {
    log({ type: "review_catch", agent: c.foundBy, piece: c.piece, problem: c.problem, detail: c.claim });
  }
  if (catches.length === 0) log({ type: "note", agent: "reviewer", detail: "No catches. Every claim has a supporting source." });

  // ---------- Stage 5: revision (the writer fixes what the reviewer caught)
  let revised = false;
  let remainingKeys = new Set();
  if (catches.length > 0) {
    log({ type: "handoff", from: "reviewer", to: "writer", detail: `${catches.length} catch(es) to fix` });
    try {
      const catchText = catches.map((c) => `${c.id}. [${c.piece}] ${c.problem}: "${c.claim}"`).join("\n");
      const rev = await askJson(
        "writer",
        WRITER,
        `${writerUser}\n\nHere is your pack and the reviewer's catches. Fix EVERY catch. If a fact supports the claim, add the right [S#] marker. If not, rewrite the sentence without that claim. Do not add new facts. Return the FULL pack in the same JSON shape.\n\nPACK:\n${JSON.stringify(pack)}\n\nCATCHES:\n${catchText}`
      );
      if (validPack(rev)) {
        pack = cleanPack(rev);
        revised = true;
        log({ type: "revision", agent: "writer", detail: "Revised pack received" });
      } else {
        log({ type: "note", agent: "writer", detail: "The revision was incomplete. The first draft is kept." });
      }
    } catch (e) {
      log({ type: "note", agent: "writer", detail: `The revision failed (${e.message}). The first draft is kept.` });
    }
    // Second check, by code only (it costs nothing)
    const again = codeCheck(pack, sources);
    remainingKeys = new Set(again.map((c) => c.piece + ":" + keyOf(c.claim)));
    log({
      type: "check",
      agent: "code check",
      detail: again.length === 0 ? "After the revision: no claim without a source is left" : `After the revision: ${again.length} claim(s) still without a source`,
    });
  }

  // Decide what happened to each catch
  const sentencesNow = piecesOf(pack).flatMap(({ piece, text }) =>
    splitSentences(text).map((sentence) => ({ key: piece + ":" + keyOf(sentence), hasCite: /\[S\d+\]/.test(sentence) }))
  );
  catches = catches.map((c) => {
    const key = c.piece + ":" + keyOf(c.claim);
    let status = "fixed";
    if (!revised || remainingKeys.has(key)) {
      status = "open";
    } else if (c.foundBy === "reviewer") {
      const still = sentencesNow.find((x) => x.key === key);
      // The sentence is still there: it counts as fixed only if a missing source marker was added
      if (still && !(c.problem === "no_source" && still.hasCite)) status = "open";
    }
    return { ...c, status };
  });
  const open = catches.filter((c) => c.status === "open").length;

  const cited = citedIds(pack);
  const usedSources = sources.filter((s) => cited.includes(s.id)).map(({ id, title, url }) => ({ id, title, url }));

  const result = {
    brand,
    focus: focus || "",
    week: new Date().toDateString(),
    plan,
    facts,
    pack,
    catches,
    needsHumanReview: open > 0,
    sources: usedSources,
    stats: {
      llmCalls: stats.llmCalls,
      searches: stats.searches,
      tokensIn: stats.tokensIn,
      tokensOut: stats.tokensOut,
      costUsd: Number(cost().toFixed(5)),
      seconds: Number(((Date.now() - started) / 1000).toFixed(1)),
    },
    log: entries,
  };
  log({
    type: "done",
    agent: "pipeline",
    detail: `Pack ready. ${catches.length} catch(es), ${catches.length - open} fixed, ${open} still open.`,
  });
  result.log = entries;
  return result;
}

export { PIECES };
