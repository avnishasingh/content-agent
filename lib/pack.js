import { promises as fs } from "fs";
import path from "path";

export function slugify(text) {
  return (
    String(text || "brand")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "brand"
  );
}

const PROBLEMS = {
  no_source: "Claim without a source",
  not_supported: "Source does not support the claim",
  overclaim: "Claim goes further than the source",
  bad_citation: "Citation points to a source that does not exist",
};

export function packToMarkdown(r) {
  const { pack } = r;
  const lines = [
    `# Weekly content pack: ${r.brand}`,
    "",
    `Week of ${r.week}. Angle: ${r.plan.angle}`,
    "",
    r.needsHumanReview
      ? "> Status: **needs human review**. The reviewer found problems that are still open. See the review report."
      : "> Status: every claim in this pack has a source. A person should still read it before posting.",
    "",
    "## Blog draft",
    "",
    `### ${pack.blog.title}`,
    "",
    pack.blog.body,
    "",
    "## Social posts",
    "",
    ...pack.social_posts.flatMap((p, i) => [`**${i + 1}. ${p.platform}**`, "", p.text, ""]),
    "## Newsletter",
    "",
    `**Subject:** ${pack.newsletter.subject}`,
    "",
    pack.newsletter.body,
    "",
    "## Sources",
    "",
    ...r.sources.map((s) => `[S${s.id}] ${s.title} - ${s.url}`),
    "",
    "The [S#] markers show which source supports each claim. Remove them before posting.",
    "",
  ];
  return lines.join("\n");
}

export function reviewToMarkdown(r) {
  const open = r.catches.filter((c) => c.status === "open").length;
  const lines = [
    `# Review report: ${r.brand}`,
    "",
    `The reviewer checked every claim in the pack against the sources. It found ${r.catches.length} problem(s): ${r.catches.length - open} fixed by the writer, ${open} still open.`,
    "",
  ];
  if (r.catches.length === 0) {
    lines.push("No claims without a source were found.", "");
  } else {
    lines.push("| # | Piece | Problem | Found by | Status | Claim |", "|---|---|---|---|---|---|");
    for (const c of r.catches) {
      const claim = c.claim.replace(/\|/g, "/").replace(/\s+/g, " ");
      lines.push(`| ${c.id} | ${c.piece} | ${PROBLEMS[c.problem] || c.problem} | ${c.foundBy} | ${c.status} | ${claim} |`);
    }
    lines.push("");
  }
  lines.push(
    "## Run summary",
    "",
    `- Model calls: ${r.stats.llmCalls}`,
    `- Web searches: ${r.stats.searches}`,
    `- Tokens: ${r.stats.tokensIn + r.stats.tokensOut}`,
    `- Estimated cost: $${r.stats.costUsd.toFixed(4)} (estimate at paid rates, free plans cost nothing)`,
    `- Time: ${r.stats.seconds} seconds`,
    ""
  );
  return lines.join("\n");
}

// Saves the three files in packs/<brand>-<date>-<time>/
export async function savePack(r, baseDir = process.cwd()) {
  const now = new Date();
  const stamp = `${now.toISOString().slice(0, 10)}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const folder = `${slugify(r.brand)}-${stamp}`;
  const dir = path.join(baseDir, "packs", folder);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "content-pack.md"), packToMarkdown(r), "utf-8");
  await fs.writeFile(path.join(dir, "review-report.md"), reviewToMarkdown(r), "utf-8");
  await fs.writeFile(path.join(dir, "tool-log.json"), JSON.stringify(r.log, null, 2), "utf-8");
  return `packs/${folder}`;
}
