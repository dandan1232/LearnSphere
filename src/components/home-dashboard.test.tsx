import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { HomeDashboard } from "@/components/home-dashboard";

const mocks = vi.hoisted(() => ({
  push: vi.fn(), listAttempts: vi.fn(), openReviewAttempt: vi.fn(), plan: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/storage/database", () => ({
  listAttempts: mocks.listAttempts, openReviewAttempt: mocks.openReviewAttempt,
}));
vi.mock("@/lib/review", () => ({ planDailyReview: mocks.plan }));

const first = { id: "first", status: "completed", quizSnapshot: { questions: Array(5) } };
const extraQuiz = { id: "extra", questions: [{ id: "six" }] };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.listAttempts.mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([undefined, "/learnsphere"])("keeps the import form under base path %s", async (basePath) => {
  vi.stubEnv("NEXT_PUBLIC_BASE_PATH", basePath);
  render(<HomeDashboard />);
  await waitFor(() => expect(mocks.plan).toHaveBeenCalled());
  expect(screen.getByLabelText("从一个公开链接开始").closest("form"))
    .toHaveAttribute("action", `${basePath ?? ""}/learn/new`);
});

it("offers extra practice without starting it or replacing the first result", async () => {
  mocks.plan.mockReturnValue({ current: first, first, dueCount: 1, quiz: extraQuiz });
  mocks.openReviewAttempt.mockResolvedValue({ id: "extra-attempt", status: "active" });
  render(<HomeDashboard />);
  expect(await screen.findByText(/本组已完成 5 题。另有 1 题到期/)).toBeVisible();
  expect(screen.getByRole("link", { name: "查看复习结果" })).toHaveAttribute("href", "/attempt/first/results");
  expect(mocks.openReviewAttempt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /再练一组/ }));
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/attempt/extra-attempt"));
  expect(mocks.openReviewAttempt).toHaveBeenCalledWith(extraQuiz);
});

it("keeps both results accessible and hides extra practice once the queue is empty", async () => {
  const current = { id: "last", status: "completed", quizSnapshot: extraQuiz };
  mocks.plan.mockReturnValue({ current, first, dueCount: 0 });
  render(<HomeDashboard />);
  expect(await screen.findByText(/今天的到期题已全部完成/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /再练一组/ })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "查看首组结果" })).toHaveAttribute("href", "/attempt/first/results");
  expect(screen.getByRole("link", { name: "查看复习结果" })).toHaveAttribute("href", "/attempt/last/results");
});
