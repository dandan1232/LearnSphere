import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SourceImporter } from "@/components/source-importer";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  putSource: vi.fn(),
  inspectLocalDocument: vi.fn(),
  selectLocalChapters: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/lib/storage/database", () => ({ putSource: mocks.putSource }));
vi.mock("@/lib/sources/local-document", () => ({
  inspectLocalDocument: mocks.inspectLocalDocument,
  selectLocalChapters: mocks.selectLocalChapters,
}));

const inspection = {
  originalUrl: "https://example.com/#/chapter-6",
  title: "第六章 框架开发实践",
  language: "zh-CN",
  adapter: "docsify",
  chapters: [
    {
      id: "chapter-6",
      title: "第六章 框架开发实践",
      url: "https://example.com/chapter-6.md",
      depth: 0,
      selected: true,
    },
    {
      id: "chapter-7",
      title: "第七章 构建智能体框架",
      url: "https://example.com/chapter-7.md",
      depth: 0,
      selected: false,
    },
  ],
  sections: [
    {
      id: "section-1",
      chapterId: "chapter-6",
      title: "AgentScope",
      locator: "6.3 AgentScope",
      text: "AgentScope 使用消息驱动架构，并强调工程化能力。",
    },
  ],
};

const localInspection = {
  ...inspection,
  originalUrl: "urn:learnsphere:file:fixture",
  adapter: "markdown",
  title: "学习讲义.md",
};

const localSource = {
  schemaVersion: 1,
  id: "source-local",
  url: localInspection.originalUrl,
  title: localInspection.title,
  language: localInspection.language,
  adapter: localInspection.adapter,
  chapters: localInspection.chapters,
  sections: localInspection.sections,
  contentHash: "fixture-hash",
  importedAt: "2026-10-16T00:00:00.000Z",
};

describe("SourceImporter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.putSource.mockResolvedValue(undefined);
    mocks.inspectLocalDocument.mockResolvedValue({ inspection: localInspection, warnings: [] });
    mocks.selectLocalChapters.mockResolvedValue(localSource);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ source: inspection }),
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, "/learnsphere"])("inspects an initial URL with base path %s and selects its chapter", async (basePath) => {
    vi.stubEnv("NEXT_PUBLIC_BASE_PATH", basePath);
    render(<SourceImporter initialUrl={inspection.originalUrl} />);

    expect(await screen.findByRole("heading", { name: inspection.title })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`${basePath ?? ""}/api/sources/inspect`, expect.objectContaining({ method: "POST" }));
    expect(screen.getByRole("checkbox", { name: /第六章 框架开发实践/ })).toBeChecked();
    expect(screen.getByText("找到 2 个可选章节 · 输出语言将跟随中文")).toBeInTheDocument();
  });

  it("previews and saves a local document without uploading its contents", async () => {
    const user = userEvent.setup();
    render(<SourceImporter initialUrl="" initialMode="file" />);
    await user.upload(screen.getByLabelText("选择要学习的文档"), new File(["# 学习讲义"], "学习讲义.md", { type: "text/markdown" }));
    expect(await screen.findByRole("heading", { name: "学习讲义.md" })).toBeInTheDocument();
    expect((screen.getByLabelText("选择要学习的文档") as HTMLInputElement).files?.[0].name).toBe("学习讲义.md");
    await user.click(screen.getByText("预览选中范围的正文"));
    expect(screen.getByText("AgentScope 使用消息驱动架构，并强调工程化能力。")).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: /第七章/ }));
    await user.click(screen.getByRole("button", { name: /确认范围，继续设置/ }));
    expect(mocks.selectLocalChapters).toHaveBeenCalledWith(localInspection, new Set(["chapter-6", "chapter-7"]));
    expect(mocks.putSource).toHaveBeenCalledWith(localSource);
    expect(mocks.push).toHaveBeenCalledWith("/learn/source-local/configure");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears the previous document when the next file cannot be parsed", async () => {
    const user = userEvent.setup();
    render(<SourceImporter initialUrl="" initialMode="file" />);
    const input = screen.getByLabelText("选择要学习的文档");
    await user.upload(input, new File(["# 好的文档"], "good.md"));
    expect(await screen.findByRole("heading", { name: "学习讲义.md" })).toBeInTheDocument();
    mocks.inspectLocalDocument.mockRejectedValueOnce(new Error("这个文件已损坏，请重新保存后再导入。"));
    await user.upload(input, new File(["bad"], "bad.pdf"));
    expect(await screen.findByRole("alert")).toHaveTextContent("这个文件已损坏");
    expect(screen.queryByRole("heading", { name: "学习讲义.md" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /确认范围，继续设置/ })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears file-specific content when returning to web links", async () => {
    const user = userEvent.setup();
    render(<SourceImporter initialUrl="" initialMode="file" />);
    await user.upload(screen.getByLabelText("选择要学习的文档"), new File(["hello"], "study.md"));
    expect(await screen.findByRole("heading", { name: "学习讲义.md" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "网页链接" }));
    expect(screen.getByLabelText("技术文档链接")).toBeInTheDocument();
    expect(screen.queryByText("预览选中范围的正文")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "学习讲义.md" })).not.toBeInTheDocument();
  });
});
