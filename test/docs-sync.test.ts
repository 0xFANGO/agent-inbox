import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();

function stripCodeBlocks(md: string): string {
  return md.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
}

function hasMarkdownLinkTo(md: string, targetFile: string): boolean {
  const clean = stripCodeBlocks(md);
  const re = /\[[^\]]+\]\(([^)#\s]+)(?:#[^)\s]*)?\)/g;
  for (const match of clean.matchAll(re)) {
    const dest = match[1].replace(/^\.\//, "");
    if (dest === targetFile) return true;
  }
  return false;
}

describe("documentation and agent rule parity", () => {
  it("keeps every docs/*.md paired with a .zh-CN.md edition and reciprocal language links", () => {
    const docsDir = resolve(ROOT, "docs");
    const files = readdirSync(docsDir)
      .filter((name) => name.endsWith(".md"))
      .sort();
    const enFiles = files.filter((name) => !name.endsWith(".zh-CN.md"));
    const zhFiles = files.filter((name) => name.endsWith(".zh-CN.md"));

    assert.ok(enFiles.length > 0, "Expected English guides under docs/");

    for (const en of enFiles) {
      const zh = en.replace(/\.md$/, ".zh-CN.md");
      assert.ok(zhFiles.includes(zh), `Missing Chinese edition docs/${zh} for docs/${en}`);
      const enText = readFileSync(resolve(docsDir, en), "utf8");
      const zhText = readFileSync(resolve(docsDir, zh), "utf8");
      assert.ok(hasMarkdownLinkTo(enText, zh), `docs/${en} must link to its Chinese edition (${zh})`);
      assert.ok(hasMarkdownLinkTo(zhText, en), `docs/${zh} must link to its English edition (${en})`);
    }

    for (const zh of zhFiles) {
      const en = zh.replace(/\.zh-CN\.md$/, ".md");
      assert.ok(enFiles.includes(en), `Missing English edition docs/${en} for docs/${zh}`);
    }
  });

  it("keeps root README.md and README.zh-CN.md linked and CLAUDE.md pointing to AGENTS.md", () => {
    const enReadme = readFileSync(resolve(ROOT, "README.md"), "utf8");
    const zhReadme = readFileSync(resolve(ROOT, "README.zh-CN.md"), "utf8");
    assert.ok(hasMarkdownLinkTo(enReadme, "README.zh-CN.md"), "README.md must link to README.zh-CN.md");
    assert.ok(hasMarkdownLinkTo(zhReadme, "README.md"), "README.zh-CN.md must link to README.md");

    const claude = readFileSync(resolve(ROOT, "CLAUDE.md"), "utf8").trim();
    assert.equal(claude, "@AGENTS.md", "CLAUDE.md must point exclusively to @AGENTS.md");
  });
});
