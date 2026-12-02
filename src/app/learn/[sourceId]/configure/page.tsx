import { QuizConfigurator } from "@/components/quiz-configurator";

export const metadata = { title: "设置测验" };

export default async function ConfigureQuizPage(props: PageProps<"/learn/[sourceId]/configure">) {
  const [{ sourceId }, { chapter }] = await Promise.all([props.params, props.searchParams]);
  const chapterId = typeof chapter === "string" ? chapter : undefined;
  return <QuizConfigurator sourceId={sourceId} chapterId={chapterId} />;
}
