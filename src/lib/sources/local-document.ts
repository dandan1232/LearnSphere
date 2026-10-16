import {
  sourceDocumentSchema,
  sourceInspectionSchema,
  type SourceChapter,
  type SourceInspection,
  type SourceSection,
} from "@/lib/domain/models";

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_CHARACTERS = 500_000;
const MAX_PDF_PAGES = 200;
const SECTION_CHARACTERS = 4_500;

interface DocumentBlock {
  title: string;
  depth: number;
  text: string;
  locator?: string;
  group?: number;
}

async function sha256(data: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
}

function splitText(text: string) {
  const parts: string[] = [];
  let remaining = text.trim();
  while (remaining.length > SECTION_CHARACTERS) {
    const boundary = remaining.lastIndexOf("\n", SECTION_CHARACTERS);
    const end = boundary > SECTION_CHARACTERS / 2 ? boundary : SECTION_CHARACTERS;
    parts.push(remaining.slice(0, end).trim());
    remaining = remaining.slice(end).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

function cleanHeading(text: string) {
  return text.replace(/\s+#+\s*$/, "").replace(/\[([^\]]+)]\([^)]*\)/g, "$1").replace(/[*_`]/g, "").trim();
}

export function markdownBlocks(markdown: string, fallbackTitle: string): DocumentBlock[] {
  const lines = markdown.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "").split("\n");
  const blocks: DocumentBlock[] = [];
  let title = fallbackTitle;
  let depth = 0;
  let content: string[] = [];
  let fence = "";
  let fenceLength = 0;
  const flush = () => {
    const text = content.join("\n").trim();
    if (text) blocks.push({ title, depth, text });
    content = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) {
        fence = marker[1][0];
        fenceLength = marker[1].length;
      } else if (marker[1][0] === fence && marker[1].length >= fenceLength && /^ {0,3}[`~]+\s*$/.test(line)) {
        fence = "";
      }
      content.push(line);
      continue;
    }
    const heading = !fence ? line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/) : null;
    const underline = !fence && line.trim() && index + 1 < lines.length
      ? lines[index + 1].match(/^ {0,3}(=+|-+)\s*$/)
      : null;
    if (heading || underline) {
      flush();
      title = cleanHeading(heading ? heading[2] : line) || fallbackTitle;
      depth = heading ? heading[1].length - 1 : underline![1][0] === "=" ? 0 : 1;
      if (underline) index += 1;
    } else {
      content.push(line);
    }
  }
  flush();
  return blocks;
}

function validateDocxArchive(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  let end = -1;
  for (let offset = buffer.byteLength - 22; offset >= Math.max(0, buffer.byteLength - 65_557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === buffer.byteLength) {
      end = offset;
      break;
    }
  }
  if (end < 0) throw new Error("这个 Word 文件已损坏，请重新保存为 .docx 后再试。");
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const directoryEnd = offset + view.getUint32(end + 12, true);
  if (count > 5_000 || directoryEnd > end || view.getUint32(end + 4, true) !== 0) {
    throw new Error("这个 Word 文件结构过于复杂，请拆分或另存为较小的 .docx 文件。");
  }
  let expandedBytes = 0;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > directoryEnd || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("这个 Word 文件已损坏，请重新保存后再试。");
    }
    if (view.getUint16(offset + 8, true) & 1) throw new Error("请先移除 Word 文件的密码保护，再导入。");
    expandedBytes += view.getUint32(offset + 24, true);
    if (expandedBytes > 64 * 1024 * 1024) throw new Error("Word 解压后的内容超过 64 MB，请拆分文件后再导入。");
    offset += 46 + view.getUint16(offset + 28, true) + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  if (offset !== directoryEnd) throw new Error("这个 Word 文件的目录不完整，请重新保存后再试。");
}

async function wordBlocks(buffer: ArrayBuffer, fallbackTitle: string) {
  validateDocxArchive(buffer);
  const mammoth = (await import("mammoth")).default;
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer }, {
    externalFileAccess: false,
    includeEmbeddedStyleMap: false,
    convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
  });
  const document = new DOMParser().parseFromString(result.value, "text/html");
  document.querySelectorAll("img,script,style,iframe").forEach((element) => element.remove());
  const blocks: DocumentBlock[] = [];
  let title = fallbackTitle;
  let depth = 0;
  let paragraphs: string[] = [];
  const flush = () => {
    if (paragraphs.length) blocks.push({ title, depth, text: paragraphs.join("\n\n") });
    paragraphs = [];
  };
  for (const element of Array.from(document.body.children)) {
    if (/^H[1-6]$/.test(element.tagName)) {
      flush();
      title = element.textContent?.trim() || fallbackTitle;
      depth = Number(element.tagName[1]) - 1;
      continue;
    }
    element.querySelectorAll("br").forEach((lineBreak) => lineBreak.replaceWith("\n"));
    const rows = element.tagName === "TABLE" ? Array.from(element.querySelectorAll("tr")) : [];
    const items = element.matches("ul,ol") ? Array.from(element.querySelectorAll("li")) : [];
    const text = rows.length
      ? rows.map((row) => Array.from(row.cells, (cell) => cell.textContent?.trim()).join(" | ")).join("\n")
      : items.length ? items.map((item) => `- ${item.textContent?.trim()}`).join("\n") : element.textContent?.trim();
    if (text) paragraphs.push(text);
  }
  flush();
  return blocks;
}

async function pdfBlocks(buffer: ArrayBuffer, onProgress?: (message: string) => void) {
  if (new TextDecoder().decode(buffer.slice(0, 5)) !== "%PDF-") {
    throw new Error("文件内容不是有效的 PDF，请检查文件后重试。");
  }
  // The bundled PDF.js build extracts text without downloading a separate worker.
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer), {
    useWasm: false,
    disableFontFace: true,
    maxImageSize: 16_777_216,
  });
  const blocks: DocumentBlock[] = [];
  let emptyPages = 0;
  let characters = 0;
  try {
    if (pdf.numPages > MAX_PDF_PAGES) throw new Error(`PDF 超过 ${MAX_PDF_PAGES} 页，请先拆分要学习的部分。`);
    const groupSize = pdf.numPages > 8 ? 5 : 1;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      onProgress?.(`正在读取 PDF 第 ${pageNumber} / ${pdf.numPages} 页…`);
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const text = content.items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
        characters += text.length;
        if (characters > MAX_TEXT_CHARACTERS) throw new Error("文档文字超过 50 万字，请拆分要学习的部分后再导入。");
        if (!text) {
          emptyPages += 1;
          continue;
        }
        const firstPage = Math.floor((pageNumber - 1) / groupSize) * groupSize + 1;
        const lastPage = Math.min(firstPage + groupSize - 1, pdf.numPages);
        blocks.push({
          title: firstPage === lastPage ? `第 ${firstPage} 页` : `第 ${firstPage}–${lastPage} 页`,
          depth: 0,
          text,
          locator: `第 ${pageNumber} 页`,
          group: firstPage,
        });
      } finally {
        page.cleanup();
      }
      if (pageNumber % 5 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  } finally {
    await pdf.loadingTask.destroy();
  }
  return { blocks, emptyPages };
}

export async function inspectLocalDocument(file: File, onProgress?: (message: string) => void) {
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (extension === "doc") throw new Error("暂不支持旧版 .doc，请在 Word 中另存为 .docx 后导入。");
  if (!["pdf", "docx", "md", "markdown"].includes(extension ?? "")) {
    throw new Error("请选择 PDF、Word（.docx）或 Markdown（.md / .markdown）文件。");
  }
  if (file.size > MAX_FILE_BYTES) throw new Error("文件超过 20 MB，请压缩或拆分后再导入。");
  if (file.size === 0) throw new Error("这个文件是空的，请选择有正文的文档。");
  const buffer = await file.arrayBuffer();
  const contentHash = await sha256(buffer);
  const title = file.name;
  const adapter = extension === "md" || extension === "markdown" ? "markdown" : extension as "pdf" | "docx";
  const warnings: string[] = [];
  let blocks: DocumentBlock[];
  try {
    if (adapter === "pdf") {
      const result = await pdfBlocks(buffer, onProgress);
      blocks = result.blocks;
      if (result.emptyPages) warnings.push(`${result.emptyPages} 页没有读取到文字，已跳过。图片和扫描内容不会用于出题。`);
    } else if (adapter === "docx") {
      onProgress?.("正在读取 Word 标题和正文…");
      blocks = await wordBlocks(buffer, title);
    } else {
      onProgress?.("正在识别 Markdown 标题…");
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      } catch {
        throw new Error("Markdown 文件编码无法识别，请另存为 UTF-8 后导入。");
      }
      if (text.includes("\0")) throw new Error("这个文件包含非文本内容，请检查是否为有效的 Markdown 文件。");
      blocks = markdownBlocks(text, title);
    }
  } catch (reason) {
    if (reason instanceof Error && /password|encrypted/i.test(`${reason.name} ${reason.message}`)) {
      throw new Error("文件有密码保护，请先移除密码后再导入。");
    }
    if (reason instanceof Error && /invalid pdf|invalidpdf|invalid xml|end of central directory|zip file/i.test(`${reason.name} ${reason.message}`)) {
      throw new Error("文件已损坏或格式不匹配，请重新保存后再导入。", { cause: reason });
    }
    if (reason instanceof Error && /Iterator|withResolvers/i.test(reason.message)) {
      throw new Error("当前浏览器版本较旧，请更新 Chrome、Edge 或 Safari 后再导入 PDF。", { cause: reason });
    }
    if (reason instanceof Error && /[\u3400-\u9fff]/.test(reason.message)) throw reason;
    throw new Error("文档读取失败，请检查文件是否损坏，或重新保存后再试。", { cause: reason });
  }
  if (!blocks.length) {
    throw new Error(adapter === "pdf"
      ? "没有提取到可用于出题的文字。扫描版 PDF 需要先识别文字，再导入。"
      : "没有找到正文，请检查文档是否为空，或是否只有图片。");
  }
  const text = blocks.map((block) => block.text).join("\n");
  if (text.length > MAX_TEXT_CHARACTERS) throw new Error("文档文字超过 50 万字，请拆分要学习的部分后再导入。");
  const originalUrl = `urn:learnsphere:file:${contentHash}`;
  const chapters: SourceChapter[] = [];
  const sections: SourceSection[] = [];
  const groups = new Map<number, string>();
  blocks.forEach((block, index) => {
    const group = block.group ?? index;
    let chapterId = groups.get(group);
    if (!chapterId) {
      chapterId = `ch-${contentHash.slice(0, 16)}-${group}`;
      groups.set(group, chapterId);
      chapters.push({ id: chapterId, title: block.title, url: `${originalUrl}#${group}`, depth: block.depth, selected: chapters.length < 3 });
    }
    splitText(block.text).forEach((part, partIndex) => {
      sections.push({
        id: `sec-${contentHash.slice(0, 16)}-${index}-${partIndex}`,
        chapterId,
        title: block.locator ?? block.title,
        locator: `${file.name} / ${(block.locator ?? block.title) === file.name ? "正文" : block.locator ?? block.title}${partIndex > 0 ? ` / 续 ${partIndex + 1}` : ""}`,
        text: part,
      });
    });
  });
  if (chapters.length > 200) throw new Error("文档超过 200 个章节，请拆分要学习的部分后再导入。");
  const sample = text.slice(0, 12_000);
  const language = (sample.match(/[\u3400-\u9fff]/g)?.length ?? 0) / Math.max(1, sample.length) > 0.04 ? "zh-CN" : "en";
  return { inspection: sourceInspectionSchema.parse({ originalUrl, title, language, adapter, chapters, sections }), warnings };
}

export async function selectLocalChapters(inspection: SourceInspection, selectedIds: Set<string>) {
  const chapters = inspection.chapters.filter((chapter) => selectedIds.has(chapter.id));
  const sections = inspection.sections.filter((section) => chapters.some((chapter) => chapter.id === section.chapterId));
  if (chapters.length === 0 || chapters.length > 8 || !sections.length) throw new Error("请选择 1–8 个有正文的章节。");
  const hash = await sha256(new TextEncoder().encode(sections.map((section) => `${section.locator}\n${section.text}`).join("\n\n")).buffer);
  return sourceDocumentSchema.parse({
    schemaVersion: 1,
    id: `src-${hash.slice(0, 24)}`,
    url: inspection.originalUrl,
    title: inspection.title,
    language: inspection.language,
    adapter: inspection.adapter,
    chapters: chapters.map((chapter) => ({ ...chapter, selected: true })),
    sections,
    contentHash: hash,
    importedAt: new Date().toISOString(),
  });
}
