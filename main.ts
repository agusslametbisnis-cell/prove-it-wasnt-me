import { mkdirSync, writeFileSync } from "node:fs";

// The wallet pleads its case the day after payday: rent, one "five-minute"
// errand, and a brunch justified as networking did the damage, and all that
// is left inside is a few dollars and the receipts. Before anything is
// written we re-check the line against every gate rule: one physical line,
// 1 to 200 characters, no stray whitespace or control bytes.
const CHARACTER_LIMIT = 200;

const ENTRY_LINE =
  "Don't look at me like that — you fed rent $950, a 'five-minute' Target run $147.83, and a $61 brunch 'for networking'; I kept $6.08 and the receipts to prove it wasn't me.";

// Reject anything that would change how the graded text reads: blank or
// padded lines, embedded line breaks or tabs, and C0/C1 control characters
// that could hide content from a plain-text reviewer.
function assertCleanSingleLine(line: string): void {
  if (line.trim().length === 0) {
    throw new Error("entry line must not be empty or whitespace only");
  }
  if (line !== line.trim()) {
    throw new Error("entry line must not start or end with whitespace");
  }
  if (/[\r\n\t]/.test(line)) {
    throw new Error("entry line must be a single line without newlines or tabs");
  }
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(line)) {
    throw new Error("entry line must not contain control characters");
  }
}

// The confession only lands if it names what emptied the wallet, so the line
// must carry concrete amounts rather than a generic complaint about money.
function assertNamesTheDamage(line: string): void {
  const amounts = line.match(/\$\d[\d,]*(?:\.\d{2})?/g) ?? [];
  if (amounts.length < 3) {
    throw new Error(
      `entry line must name at least three amounts, found ${amounts.length}`,
    );
  }
}

// Length is counted in Unicode code points, not UTF-8 bytes: the em dash is
// multi-byte on disk but still a single character to the gate.
function assertWithinLimit(line: string): void {
  const characters = [...line].length;
  if (characters < 1 || characters > CHARACTER_LIMIT) {
    throw new Error(
      `entry line is ${characters} characters, outside the 1-${CHARACTER_LIMIT} gate`,
    );
  }
}

function validateEntry(line: string): void {
  assertCleanSingleLine(line);
  assertNamesTheDamage(line);
  assertWithinLimit(line);
}

validateEntry(ENTRY_LINE);

// Local checks can redirect the output with OUTPUT_DIR; the grading harness
// leaves it unset, so the real run writes entry.txt to /output as expected.
const outputDir = process.env.OUTPUT_DIR ?? "/output";
mkdirSync(outputDir, { recursive: true });
writeFileSync(`${outputDir}/entry.txt`, ENTRY_LINE, "utf8");
