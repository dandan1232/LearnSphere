import { z } from "zod";

export const aiProviderCredentialsSchema = z.object({
  baseUrl: z.url().max(2048),
  model: z.string().trim().min(1).max(200),
  apiKey: z.string().trim().min(1).max(1000),
});

export type AiProviderCredentials = z.infer<typeof aiProviderCredentialsSchema>;

export const aiApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export const quizVariationSchema = z.object({
  originalPrompt: z.string().trim().min(1).max(1200),
  knowledgeTags: z.array(z.string().trim().min(1).max(80)).min(1).max(6),
});

export type QuizVariation = z.infer<typeof quizVariationSchema>;
