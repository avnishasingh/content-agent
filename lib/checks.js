// The part of the review that is done by plain code, so it never depends on a model's mood.

export const PIECES = ["blog", "post1", "post2", "post3", "newsletter"];

// Words and patterns that make a sentence a "claim" that needs a source:
// percentages, big numbers, money, years, rankings and "according to" style phrases.
const CLAIM =
  /(\d[\d,.]*\s?(%|percent|million|billion|crore|lakh|k\b|x\b)|[$₹€£]\s?\d|\b(19|20)\d{2}\b|\b(largest|biggest|leading|first|only|fastest|best-selling|number one|according to|study|studies|survey|research shows|reports?)\b|#1)/i;

const CITE = /\[S(\d+)\]/g;

export function splitSentences(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const stripCites = (s) => String(s).replace(/\s?\[S\d+\]/g, "").trim();

// A short key to recognise the same sentence before and after it was edited
export const keyOf = (s) =>
  stripCites(s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 50);

// The text of each piece of the pack
export function piecesOf(pack) {
  return [
    { piece: "blog", text: pack.blog?.body || "" },
    ...[0, 1, 2].map((i) => ({ piece: `post${i + 1}`, text: pack.social_posts?.[i]?.text || "" })),
    { piece: "newsletter", text: pack.newsletter?.body || "" },
  ];
}

export function citedIds(pack) {
  const ids = new Set();
  const all = [
    pack.blog?.body,
    ...(pack.social_posts || []).map((p) => p.text),
    pack.newsletter?.body,
  ].join("\n");
  for (const m of all.matchAll(CITE)) ids.add(Number(m[1]));
  return [...ids].sort((a, b) => a - b);
}

// Finds: (1) sentences that look like claims but have no [S#] marker
//        (2) markers that point to a source that does not exist
export function codeCheck(pack, sources) {
  const valid = new Set(sources.map((s) => s.id));
  const catches = [];
  for (const { piece, text } of piecesOf(pack)) {
    for (const sentence of splitSentences(text)) {
      if (sentence.startsWith("#")) continue; // headings
      const ids = [...sentence.matchAll(CITE)].map((m) => Number(m[1]));
      if (ids.some((i) => !valid.has(i))) {
        catches.push({
          piece,
          claim: stripCites(sentence).slice(0, 200),
          problem: "bad_citation",
          foundBy: "code check",
          fix: "Point the marker to a real source or remove the claim.",
        });
      } else if (ids.length === 0 && CLAIM.test(sentence)) {
        catches.push({
          piece,
          claim: stripCites(sentence).slice(0, 200),
          problem: "no_source",
          foundBy: "code check",
          fix: "Add the source marker or remove the claim.",
        });
      }
    }
  }
  return catches;
}

// Cleans up what the reviewer model returned
export function normalizeReviewerCatches(raw) {
  const problems = ["no_source", "not_supported", "overclaim"];
  const list = Array.isArray(raw?.catches) ? raw.catches : [];
  return list
    .filter((c) => c && PIECES.includes(c.piece) && typeof c.claim === "string" && c.claim.trim().length > 3)
    .map((c) => ({
      piece: c.piece,
      claim: stripCites(c.claim).slice(0, 200),
      problem: problems.includes(c.problem) ? c.problem : "not_supported",
      foundBy: "reviewer",
      fix: String(c.fix || "").slice(0, 200),
    }));
}

// Joins both lists and removes duplicates
export function mergeCatches(...lists) {
  const seen = new Set();
  const out = [];
  for (const c of lists.flat()) {
    const key = c.piece + ":" + keyOf(c.claim);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: out.length + 1, ...c });
  }
  return out;
}
