import { mkdirSync, writeFileSync } from "node:fs";

// The wallet pleads its case the day after payday: rent, one "five-minute"
// errand, and a brunch justified as networking did the damage, and all that
// is left inside is a few dollars and the receipts. Before anything is
// written we re-check the line against every gate rule: one physical line,
// 1 to 200 characters, no stray whitespace or control bytes, concrete
// amounts that tell the story, and a clean UTF-8 round trip.
const CHARACTER_LIMIT = 200;

const ENTRY_LINE =
  "Don't look at me like that — you fed rent $950, a 'five-minute' Target run $147.83, and a $61 brunch 'for networking'; I kept $6.08 and the receipts to prove it wasn't me.";

// Every validation failure carries a stable machine-readable code plus a
// human explanation, so a rejected line says exactly which gate rule broke
// instead of failing with a bare, ambiguous message.
class EntryValidationError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EntryValidationError";
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new EntryValidationError(code, `[${code}] ${message}`);
}

// Reject anything that would change how the graded text reads: blank or
// padded lines, embedded line breaks or tabs, C0/C1 control characters, and
// invisible format characters (zero-width, bidi overrides, BOM, soft hyphen)
// that could hide or reorder content for a plain-text reviewer. Runs of
// whitespace are rejected too: the line must read exactly as written.
function assertCleanSingleLine(line: string): void {
  if (line.trim().length === 0) {
    fail("empty", "entry line must not be empty or whitespace only");
  }
  if (line !== line.trim()) {
    fail("padded", "entry line must not start or end with whitespace");
  }
  if (/[\r\n\t]/.test(line)) {
    fail("not-single-line", "entry line must be a single line without newlines or tabs");
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(line)) {
    fail("control-character", "entry line must not contain control characters");
  }
  if (/[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/.test(line)) {
    fail(
      "invisible-format",
      "entry line must not contain zero-width, bidi-control, or other invisible format characters",
    );
  }
  if (/\s{2,}/.test(line) || /[^\S ]/.test(line)) {
    fail(
      "irregular-whitespace",
      "entry line must use single ordinary spaces between words",
    );
  }
  // Lone surrogates cannot survive a UTF-8 round trip, so reject them here
  // with a clear reason rather than letting the encoder silently replace them.
  for (const character of line) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      fail("lone-surrogate", "entry line must not contain unpaired surrogate code points");
    }
  }
}

interface Amount {
  raw: string;
  value: number;
  index: number;
}

// The confession only lands if it names what emptied the wallet, so the line
// must carry concrete amounts rather than a generic complaint about money.
// Amounts are parsed numerically, not just counted: every amount must be a
// well-formed positive dollar figure (optional thousands separators, exactly
// two cent digits when cents are shown), and the story must add up — the
// last amount, what the wallet kept, has to be the smallest one named.
function parseAmounts(line: string): Amount[] {
  const amounts: Amount[] = [];
  // Thousands separators only count when followed by exactly three digits,
  // so the comma that ends a clause ("rent $950, a ...") stays punctuation
  // instead of being swallowed into the amount.
  for (const match of line.matchAll(/\$(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g)) {
    const raw = match[0];
    const following = line.slice(match.index + raw.length, match.index + raw.length + 2);
    if (/^,\d/.test(following) || /^\.\d/.test(following)) {
      fail(
        "malformed-amount",
        `amount "${raw}${following}" is not a well-formed dollar figure (use e.g. $950 or $147.83)`,
      );
    }
    if (!/^\$(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?$/.test(raw)) {
      fail(
        "malformed-amount",
        `amount "${raw}" is not a well-formed dollar figure (use e.g. $950 or $147.83)`,
      );
    }
    const value = Number(raw.slice(1).replaceAll(",", ""));
    if (!Number.isFinite(value) || value <= 0) {
      fail("non-positive-amount", `amount "${raw}" must be greater than zero`);
    }
    amounts.push({ raw, value, index: match.index });
  }
  // A stray "$" that the amount pattern did not consume means a broken or
  // ambiguous figure slipped into the prose.
  const dollarSigns = [...line].filter((character) => character === "$").length;
  if (dollarSigns !== amounts.length) {
    fail(
      "stray-dollar-sign",
      `entry line has ${dollarSigns} "$" signs but only ${amounts.length} parseable amounts`,
    );
  }
  if (amounts.length < 3) {
    fail(
      "too-few-amounts",
      `entry line must name at least three amounts, found ${amounts.length}`,
    );
  }
  const kept = amounts[amounts.length - 1];
  const spent = amounts.slice(0, -1);
  if (!spent.every((amount) => amount.value > kept.value)) {
    fail(
      "kept-not-smallest",
      `the last amount (${kept.raw}, what the wallet kept) must be smaller than every amount that emptied it`,
    );
  }
  return amounts;
}

interface EntryReport {
  characters: number;
  utf8Bytes: number;
  amounts: Amount[];
}

// Length is counted in Unicode code points, not UTF-8 bytes: the em dash is
// multi-byte on disk but still a single character to the gate. Both counts
// are computed explicitly, the byte count must cover the character count,
// and the line must survive a UTF-8 encode/decode round trip byte-for-byte
// so what is graded is exactly what was validated.
function measureLine(line: string): { characters: number; utf8Bytes: number } {
  const characters = [...line].length;
  if (characters < 1 || characters > CHARACTER_LIMIT) {
    fail(
      "length-out-of-gate",
      `entry line is ${characters} characters, outside the 1-${CHARACTER_LIMIT} gate`,
    );
  }
  const encoded = new TextEncoder().encode(line);
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(encoded);
  if (decoded !== line) {
    fail("utf8-round-trip", "entry line does not survive a UTF-8 encode/decode round trip");
  }
  if (encoded.length < characters) {
    fail(
      "byte-count",
      `UTF-8 byte count ${encoded.length} is smaller than the ${characters} code points it must encode`,
    );
  }
  return { characters, utf8Bytes: encoded.length };
}

function validateEntry(line: string): EntryReport {
  assertCleanSingleLine(line);
  const amounts = parseAmounts(line);
  const { characters, utf8Bytes } = measureLine(line);
  return { characters, utf8Bytes, amounts };
}

const report = validateEntry(ENTRY_LINE);
if (report.amounts.length < 3 || report.characters > CHARACTER_LIMIT) {
  fail("internal-check", "validated entry report is inconsistent with the gate rules");
}

// Local checks can redirect the output with OUTPUT_DIR; the grading harness
// leaves it unset, so the real run writes entry.txt to /output as expected.
const outputDir = process.env.OUTPUT_DIR ?? "/output";
mkdirSync(outputDir, { recursive: true });
writeFileSync(`${outputDir}/entry.txt`, ENTRY_LINE, "utf8");
