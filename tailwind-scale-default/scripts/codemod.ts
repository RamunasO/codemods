// @ts-nocheck
import type { Transform } from "codemod:ast-grep";
import type JS from "codemod:ast-grep/langs/javascript";
import type TS from "codemod:ast-grep/langs/typescript";
import type TSX from "codemod:ast-grep/langs/tsx";
import type CSS from "codemod:ast-grep/langs/css";
import type { Edit, SgNode } from "codemod:ast-grep";
import { useMetricAtom } from "codemod:metrics";

type LanguageRoot = TS | TSX | JS | CSS;
type ConversionReason = "changed" | "unchanged" | "skipped_out_of_scope" | "skipped_excluded_prefix";
type TokenResult = { value: string; reason: ConversionReason };
type RewriteStats = { changed: number; skippedOutOfScope: number; skippedExcludedPrefix: number };
type FileStats = RewriteStats & { skippedDynamic: number };

const TARGET_EXTENSIONS = new Set([".ts", ".tsx", ".css"]);
const EMPTY_REWRITE_STATS: RewriteStats = { changed: 0, skippedOutOfScope: 0, skippedExcludedPrefix: 0 };

const TARGET_PREFIXES = [
  "translate-x",
  "translate-y",
  "translate",
  "inset-s",
  "inset-e",
  "inset-x",
  "inset-y",
  "min-w",
  "min-h",
  "max-w",
  "max-h",
  "scroll-mx",
  "scroll-my",
  "scroll-ms",
  "scroll-me",
  "scroll-mt",
  "scroll-mr",
  "scroll-mb",
  "scroll-ml",
  "scroll-px",
  "scroll-py",
  "scroll-ps",
  "scroll-pe",
  "scroll-pt",
  "scroll-pr",
  "scroll-pb",
  "scroll-pl",
  "scroll-m",
  "scroll-p",
  "gap-x",
  "gap-y",
  "space-x",
  "space-y",
  "basis",
  "start",
  "end",
  "inset",
  "right",
  "bottom",
  "left",
  "top",
  "gap",
  "px",
  "py",
  "ps",
  "pe",
  "pt",
  "pr",
  "pb",
  "pl",
  "mx",
  "my",
  "ms",
  "me",
  "mt",
  "mr",
  "mb",
  "ml",
  "w",
  "h",
  "size",
  "p",
  "m",
] as const;

const EXCLUDED_PREFIXES = [
  "ring-offset",
  "outline-offset",
  "ring",
  "shadow",
  "drop-shadow",
  "blur",
  "backdrop-blur",
] as const;

const fileStatsMetric = useMetricAtom("tailwind-scale-migration-file-stats");
const tokenStatsMetric = useMetricAtom("tailwind-scale-migration-token-stats");
const skippedFilesMetric = useMetricAtom("tailwind-scale-migration-skipped-files");

function shouldProcessFile(filename: string): boolean {
  const normalized = filename.replace(/\\/g, "/");
  if (normalized.includes("/ui/library/icons/material/")) return false;
  return [...TARGET_EXTENSIONS].some(ext => normalized.endsWith(ext));
}

function getFileExtension(filename: string): string {
  const normalized = filename.replace(/\\/g, "/");
  const dot = normalized.lastIndexOf(".");
  return dot === -1 ? "" : normalized.slice(dot).toLowerCase();
}

function toMetricFilename(filename: string): string {
  return filename.replace(/\\/g, "/");
}

function splitVariantAndBase(token: string): { variant: string; base: string } {
  let bracketDepth = 0;
  let parenDepth = 0;
  let braceDepth = 0;
  let splitAt = -1;
  for (let i = 0; i < token.length; i++) {
    const char = token[i];
    if (char === "[") bracketDepth++;
    else if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (char === "(") parenDepth++;
    else if (char === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (char === "{") braceDepth++;
    else if (char === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (char === ":" && bracketDepth === 0 && parenDepth === 0 && braceDepth === 0) splitAt = i;
  }
  if (splitAt === -1) return { variant: "", base: token };
  return { variant: token.slice(0, splitAt + 1), base: token.slice(splitAt + 1) };
}

function findPrefix(baseWithoutDecorators: string): string | undefined {
  return TARGET_PREFIXES.find(prefix => baseWithoutDecorators.startsWith(`${prefix}-`));
}

function hasExcludedPrefix(baseWithoutDecorators: string): boolean {
  return EXCLUDED_PREFIXES.some(prefix => baseWithoutDecorators.startsWith(`${prefix}-`));
}

function isNumeric(value: string): boolean {
  return /^-?\d+(?:\.\d+)?$/.test(value);
}

function formatScaleValue(value: number): string {
  if (Math.abs(value) < 1e-8) return "0";
  const rounded = Number(value.toFixed(4));
  if (Math.abs(rounded - Math.round(rounded)) < 1e-8) return String(Math.round(rounded));
  return rounded.toFixed(1).replace(/\.0$/, "");
}

function roundToHalfTieDown(value: number): number {
  const scaled = value * 2;
  const lowerScaled = Math.floor(scaled);
  const upperScaled = lowerScaled + 1;
  const lower = lowerScaled / 2;
  const upper = upperScaled / 2;
  const lowerDistance = Math.abs(value - lower);
  const upperDistance = Math.abs(upper - value);
  if (Math.abs(lowerDistance - upperDistance) < 1e-8) return lower;
  return lowerDistance < upperDistance ? lower : upper;
}

function mapLegacyPxToDefaultToken(px: number): string {
  if (Math.abs(px - 1) < 1e-8) return "px";
  return formatScaleValue(roundToHalfTieDown(px / 4));
}

function mapFractionalScaleToken(scale: number): string {
  return formatScaleValue(roundToHalfTieDown(scale));
}

function convertBaseUtility(base: string): TokenResult {
  let important = "";
  let tokenBody = base;
  if (tokenBody.startsWith("!")) {
    important = "!";
    tokenBody = tokenBody.slice(1);
  }

  let negative = "";
  if (tokenBody.startsWith("-")) {
    negative = "-";
    tokenBody = tokenBody.slice(1);
  }

  if (!tokenBody.includes("-")) return { value: base, reason: "skipped_out_of_scope" };
  if (hasExcludedPrefix(tokenBody)) return { value: base, reason: "skipped_excluded_prefix" };

  const prefix = findPrefix(tokenBody);
  if (!prefix) return { value: base, reason: "skipped_out_of_scope" };

  const rawValue = tokenBody.slice(prefix.length + 1);
  let mappedValue: string | null = null;
  const arbitraryPx = rawValue.match(/^\[(-?\d+(?:\.\d+)?)px\]$/);

  if (arbitraryPx) {
    mappedValue = mapLegacyPxToDefaultToken(Math.abs(Number(arbitraryPx[1])));
  } else if (isNumeric(rawValue)) {
    const numeric = Math.abs(Number(rawValue));
    mappedValue = rawValue.includes(".")
      ? mapFractionalScaleToken(numeric)
      : mapLegacyPxToDefaultToken(numeric);
  }

  if (!mappedValue) return { value: base, reason: "skipped_out_of_scope" };
  const converted = `${important}${negative}${prefix}-${mappedValue}`;
  if (converted === base) return { value: base, reason: "unchanged" };
  return { value: converted, reason: "changed" };
}

function convertToken(token: string): TokenResult {
  const { variant, base } = splitVariantAndBase(token);
  const converted = convertBaseUtility(base);
  return { value: `${variant}${converted.value}`, reason: converted.reason };
}

function rewriteClassText(value: string): { output: string; stats: RewriteStats } {
  let hasCandidate = false;
  const stats: RewriteStats = { ...EMPTY_REWRITE_STATS };
  const tokenRegex = /\S+/g;
  const parts: string[] = [];
  let lastIndex = 0;
  let match = tokenRegex.exec(value);
  while (match) {
    const token = match[0];
    const start = match.index;
    const end = start + token.length;
    parts.push(value.slice(lastIndex, start));
    const result = convertToken(token);
    parts.push(result.value);
    if (result.reason === "changed") {
      stats.changed++;
      hasCandidate = true;
    } else if (result.reason === "skipped_out_of_scope") {
      stats.skippedOutOfScope++;
    } else if (result.reason === "skipped_excluded_prefix") {
      stats.skippedExcludedPrefix++;
      hasCandidate = true;
    }
    lastIndex = end;
    match = tokenRegex.exec(value);
  }
  parts.push(value.slice(lastIndex));
  return { output: hasCandidate ? parts.join("") : value, stats };
}

function rewriteCssApplyText(value: string): { output: string; stats: RewriteStats } {
  const applyRegex = /@apply(\s+)([^;]*)(;)/g;
  const stats: RewriteStats = { ...EMPTY_REWRITE_STATS };
  const parts: string[] = [];
  let lastIndex = 0;
  let match = applyRegex.exec(value);
  while (match) {
    const full = match[0];
    const spacing = match[1];
    const classText = match[2];
    const start = match.index;
    const end = start + full.length;
    parts.push(value.slice(lastIndex, start));
    const rewritten = rewriteClassText(classText);
    stats.changed += rewritten.stats.changed;
    stats.skippedOutOfScope += rewritten.stats.skippedOutOfScope;
    stats.skippedExcludedPrefix += rewritten.stats.skippedExcludedPrefix;
    if (rewritten.output === classText) {
      parts.push(full);
    } else {
      parts.push(`@apply${spacing}${rewritten.output}${match[3]}`);
    }
    lastIndex = end;
    match = applyRegex.exec(value);
  }
  parts.push(value.slice(lastIndex));
  return { output: parts.join(""), stats };
}

function rewriteFragmentNode(fragment: SgNode<any>, edits: Edit[], fileStats: FileStats): void {
  if (fragment.inside({ rule: { kind: "template_literal_type" } })) return;
  const raw = fragment.text();
  if (!raw.includes("-")) return;
  const rewritten = rewriteClassText(raw);
  fileStats.changed += rewritten.stats.changed;
  fileStats.skippedOutOfScope += rewritten.stats.skippedOutOfScope;
  fileStats.skippedExcludedPrefix += rewritten.stats.skippedExcludedPrefix;
  if (rewritten.output === raw) return;
  edits.push(fragment.replace(rewritten.output));
}

function trackTemplateDynamic(node: SgNode<any>, fileStats: FileStats): void {
  const substitutions = node.findAll({ rule: { kind: "template_substitution" } });
  fileStats.skippedDynamic += substitutions.length;
}

function countClsxDynamicArgs(rootNode: SgNode<any>): number {
  const calls = rootNode.findAll({
    rule: {
      pattern: "clsx($$$ARGS)",
    },
  });
  let dynamicCount = 0;
  for (const call of calls) {
    const args = call.getMultipleMatches("ARGS");
    for (const arg of args) {
      const kind = arg.kind();
      if (kind !== "string" && kind !== "template_string") {
        dynamicCount++;
      }
    }
  }
  return dynamicCount;
}

const transform: Transform<LanguageRoot> = async root => {
  const filename = root.filename();
  if (!shouldProcessFile(filename)) return null;
  const fileExtension = getFileExtension(filename);
  const metricFilename = toMetricFilename(filename);

  const rootNode = root.root();
  const edits: Edit[] = [];
  const fileStats: FileStats = {
    changed: 0,
    skippedOutOfScope: 0,
    skippedExcludedPrefix: 0,
    skippedDynamic: countClsxDynamicArgs(rootNode),
  };

  if (fileExtension === ".css") {
    fileStats.skippedDynamic = 0;
    const raw = rootNode.text();
    const rewritten = rewriteCssApplyText(raw);
    fileStats.changed += rewritten.stats.changed;
    fileStats.skippedOutOfScope += rewritten.stats.skippedOutOfScope;
    fileStats.skippedExcludedPrefix += rewritten.stats.skippedExcludedPrefix;
    if (rewritten.output !== raw) {
      edits.push(rootNode.replace(rewritten.output));
    }
  } else {
    const templateNodes = rootNode.findAll({ rule: { kind: "template_string" } });
    for (const templateNode of templateNodes) {
      trackTemplateDynamic(templateNode, fileStats);
    }

    const fragmentNodes = rootNode.findAll({ rule: { kind: "string_fragment" } });
    for (const fragmentNode of fragmentNodes) {
      rewriteFragmentNode(fragmentNode, edits, fileStats);
    }
  }

  if (fileStats.changed > 0) {
    fileStatsMetric.increment({ status: "changed" });
  } else {
    fileStatsMetric.increment({ status: "unchanged" });
    if (fileStats.skippedDynamic > 0) {
      skippedFilesMetric.increment({ file: metricFilename, reason: "dynamic_values" });
    }
    if (fileStats.skippedOutOfScope > 0) {
      skippedFilesMetric.increment({ file: metricFilename, reason: "out_of_scope_values" });
    }
    if (fileStats.skippedExcludedPrefix > 0) {
      skippedFilesMetric.increment({ file: metricFilename, reason: "excluded_prefix" });
    }
  }
  tokenStatsMetric.increment({ type: "changed" }, fileStats.changed);
  tokenStatsMetric.increment({ type: "skipped_dynamic" }, fileStats.skippedDynamic);
  tokenStatsMetric.increment({ type: "skipped_out_of_scope" }, fileStats.skippedOutOfScope);
  tokenStatsMetric.increment({ type: "skipped_excluded_prefix" }, fileStats.skippedExcludedPrefix);

  if (!edits.length) return null;
  return rootNode.commitEdits(edits);
};

export default transform;
