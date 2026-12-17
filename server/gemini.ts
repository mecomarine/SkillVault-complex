import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

function safeParseJson<T>(rawText: string): T {
  const cleaned = String(rawText || '{}')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface GeneratedGuideManuscript {
  title: string;
  subtitle: string;
  description: string;
  whatYouLearn: string[];
  whoIsItFor: string[];
  disclaimer: string;
  introduction: string;
  chapters: Array<{
    number: number;
    title: string;
    summary: string;
    keyTakeaways: string[];
    sections: Array<{
      heading: string;
      paragraphs: string[];
      bulletPoints?: string[];
      checklist?: string[];
      table?: {
        headers: string[];
        rows: string[][];
      };
      callout?: {
        title: string;
        body: string;
      };
    }>;
  }>;
  illustrativeCaseStudy: {
    title: string;
    context: string;
    executionSteps: string[];
    realisticOutcomes: string;
  };
  actionPlan30Days: Array<{
    week: string;
    focus: string;
    tasks: string[];
  }>;
  conclusion: string;
  references: Array<{
    title: string;
    publisher: string;
    url: string;
    note: string;
  }>;
}

export async function researchTopicWithGemini(topic: string, categoryName: string): Promise<{
  researchSummary: string;
  keySources: Array<{ title: string; publisher: string; url: string; note: string }>;
}> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Conduct thorough, factual domain research for a premium SkillVault digital PDF guide.
Topic: "${topic}"
Category: "${categoryName}"

Requirements:
- Focus on verifiable industry standards, official documentation, educational institutions, and reputable tools.
- Do NOT fabricate statistics, earnings claims, or fake testimonials.
- Provide a structured research brief and 5–8 credible official reference resources with real, accurate URLs.`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          researchSummary: { type: Type.STRING },
          keySources: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                publisher: { type: Type.STRING },
                url: { type: Type.STRING },
                note: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
  });

  const raw = (response.text || '{}').trim();
  return safeParseJson(raw);
}

export async function generateFullGuideManuscript(
  topic: string,
  categoryName: string,
  researchSummary: string
): Promise<GeneratedGuideManuscript> {
  const ai = getGeminiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Write a comprehensive, authoritative, publication-grade practical manual for SkillVault.
Title / Topic: "${topic}"
Category: "${categoryName}"
Research Brief: ${researchSummary}

Editorial Standards (CRITICAL):
- Produce 8 substantive chapters with zero filler or repetition.
- Each chapter must contain 2–3 deep sections with multi-paragraph practical instruction, real-world workflows, actionable checklists, and structured comparison tables where helpful.
- Include an illustrative case study clearly labeled as illustrative (never claim it is a verified real client).
- Include a practical 4-week (30-day) execution roadmap.
- Never fabricate statistics, earnings promises, or fake testimonials.
- Include an appropriate professional disclaimer if the topic relates to income, business, investments, or technology.
- Include 6–8 verified, reputable official reference links.`,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          description: { type: Type.STRING },
          whatYouLearn: { type: Type.ARRAY, items: { type: Type.STRING } },
          whoIsItFor: { type: Type.ARRAY, items: { type: Type.STRING } },
          disclaimer: { type: Type.STRING },
          introduction: { type: Type.STRING },
          chapters: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                number: { type: Type.INTEGER },
                title: { type: Type.STRING },
                summary: { type: Type.STRING },
                keyTakeaways: { type: Type.ARRAY, items: { type: Type.STRING } },
                sections: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      heading: { type: Type.STRING },
                      paragraphs: { type: Type.ARRAY, items: { type: Type.STRING } },
                      bulletPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
                      checklist: { type: Type.ARRAY, items: { type: Type.STRING } },
                      callout: {
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          body: { type: Type.STRING },
                        },
                      },
                      table: {
                        type: Type.OBJECT,
                        properties: {
                          headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                          rows: {
                            type: Type.ARRAY,
                            items: { type: Type.ARRAY, items: { type: Type.STRING } },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          illustrativeCaseStudy: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              context: { type: Type.STRING },
              executionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
              realisticOutcomes: { type: Type.STRING },
            },
          },
          actionPlan30Days: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                week: { type: Type.STRING },
                focus: { type: Type.STRING },
                tasks: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
            },
          },
          conclusion: { type: Type.STRING },
          references: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                publisher: { type: Type.STRING },
                url: { type: Type.STRING },
                note: { type: Type.STRING },
              },
            },
          },
        },
      },
    },
  });

  const raw = (response.text || '{}').trim();
  return safeParseJson<GeneratedGuideManuscript>(raw);
}
