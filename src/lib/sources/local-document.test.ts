import { File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sourceDocumentSchema } from "@/lib/domain/models";
import { inspectLocalDocument, markdownBlocks, MAX_FILE_BYTES, selectLocalChapters } from "@/lib/sources/local-document";

vi.mock("mammoth", async () => {
  const mammothModule = await vi.importActual<{ default: typeof import("mammoth") }>("mammoth");
  const parser = mammothModule.default;
  return {
    default: {
      ...parser,
      // Vitest runs in Node; adapt the browser input while exercising the real DOCX parser.
      convertToHtml: (input: { arrayBuffer: ArrayBuffer }, options: Parameters<typeof parser.convertToHtml>[1]) =>
        parser.convertToHtml({ buffer: Buffer.from(input.arrayBuffer) }, options),
    },
  };
});

function file(data: string | Uint8Array, name: string) {
  return new NodeFile([data], name) as unknown as File;
}

async function fixture(name: string) {
  return file(await readFile(resolve("src/test/fixtures", name)), name);
}

describe("local document import", () => {
  beforeEach(() => vi.stubGlobal("crypto", webcrypto));
  afterEach(() => vi.unstubAllGlobals());

  it("keeps introductory text and ignores headings inside fenced Markdown examples", async () => {
    const { inspection } = await inspectLocalDocument(await fixture("study.md"));
    expect(inspection.adapter).toBe("markdown");
    expect(inspection.language).toBe("zh-CN");
    expect(inspection.chapters.map((chapter) => chapter.title)).toEqual(["study.md", "主动回忆", "间隔复习"]);
    expect(inspection.chapters.filter((chapter) => chapter.selected)).toHaveLength(3);
    expect(inspection.sections[0].text).toContain("验证文档导入");
    expect(inspection.sections[2].text).toContain("# 这是代码示例");
    expect(inspection.sections[1].locator).toBe("study.md / 主动回忆");
  });

  it("recognizes underlined headings and preserves short paragraphs", () => {
    expect(markdownBlocks("简介\n\n标题\n====\n很短的正文。\n\n下一节\n---\n另一段。", "讲义")).toEqual([
      { title: "讲义", depth: 0, text: "简介" },
      { title: "标题", depth: 0, text: "很短的正文。" },
      { title: "下一节", depth: 1, text: "另一段。" },
    ]);
  });

  it("extracts real PDF pages with original page numbers and reports skipped empty pages", async () => {
    const { inspection, warnings } = await inspectLocalDocument(await fixture("study.pdf"));
    expect(inspection.chapters.map((chapter) => chapter.title)).toEqual(["第 1 页", "第 2 页"]);
    expect(inspection.sections[0].locator).toBe("study.pdf / 第 1 页");
    expect(inspection.sections[1].text).toContain("Spaced repetition");
    expect(warnings[0]).toContain("1 页没有读取到文字");
  });

  it("extracts real Word headings, introductory paragraphs and table text", async () => {
    const { inspection } = await inspectLocalDocument(await fixture("study.docx"));
    expect(inspection.adapter).toBe("docx");
    expect(inspection.chapters.map((chapter) => chapter.title)).toEqual(["study.docx", "主动回忆", "间隔复习"]);
    expect(inspection.sections[0].text).toContain("引言");
    expect(inspection.sections[2].text).toContain("第一次 | 一天后");
  });

  it("retains embedded Chinese PDF text and detects its language", async () => {
    const { inspection } = await inspectLocalDocument(await fixture("chinese.pdf"));
    expect(inspection.language).toBe("zh-CN");
    expect(inspection.sections[0].text).toContain("主动回忆可以帮助学习者检查是否真正理解");
  });

  it("explains that PDF passwords must be removed before import", async () => {
    await expect(inspectLocalDocument(await fixture("protected.pdf"))).rejects.toThrow("移除密码");
  });

  it("saves only selected chapters in a source accepted by the quiz workflow", async () => {
    const { inspection } = await inspectLocalDocument(await fixture("study.md"));
    const selected = inspection.chapters[1];
    const source = await selectLocalChapters(inspection, new Set([selected.id]));
    expect(sourceDocumentSchema.safeParse(source).success).toBe(true);
    expect(source.chapters.map((chapter) => chapter.id)).toEqual([selected.id]);
    expect(source.sections.every((section) => section.chapterId === selected.id)).toBe(true);
    const other = await selectLocalChapters(inspection, new Set([inspection.chapters[2].id]));
    expect(other.id).not.toBe(source.id);
    expect((await selectLocalChapters(inspection, new Set([selected.id]))).id).toBe(source.id);
  });

  it("splits long unstructured text without discarding its ending", async () => {
    const original = "学习内容。".repeat(2_000) + "结尾证据";
    const { inspection } = await inspectLocalDocument(file(original, "long.md"));
    expect(inspection.chapters).toHaveLength(1);
    expect(inspection.sections.length).toBeGreaterThan(1);
    expect(inspection.sections.every((section) => section.text.length <= 4_500)).toBe(true);
    expect(inspection.sections.at(-1)?.text).toContain("结尾证据");
  });

  it("explains unsupported, empty, oversized and invalid file formats", async () => {
    await expect(inspectLocalDocument(file("old", "old.doc"))).rejects.toThrow("另存为 .docx");
    await expect(inspectLocalDocument(file("", "empty.md"))).rejects.toThrow("空的");
    await expect(inspectLocalDocument(file("hello", "image.png"))).rejects.toThrow("请选择 PDF");
    await expect(inspectLocalDocument(file("bad", "bad.pdf"))).rejects.toThrow("不是有效的 PDF");
    await expect(inspectLocalDocument(file("bad", "bad.docx"))).rejects.toThrow("已损坏");
    const large = file("large", "large.md");
    Object.defineProperty(large, "size", { value: MAX_FILE_BYTES + 1 });
    await expect(inspectLocalDocument(large)).rejects.toThrow("20 MB");
  });

  it("rejects PDFs without extractable text and invalid text encodings", async () => {
    await expect(inspectLocalDocument(await fixture("empty.pdf"))).rejects.toThrow("扫描版 PDF");
    await expect(inspectLocalDocument(file(new Uint8Array([0xff, 0xfe, 0x61]), "legacy.md"))).rejects.toThrow("UTF-8");
  });
});
