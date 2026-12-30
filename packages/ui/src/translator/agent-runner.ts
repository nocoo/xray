import { isStepCount, jsonSchema, type LanguageModel, tool, ToolLoopAgent } from "ai";
import { z } from "zod";

import { DEFAULT_TRANSLATION_PROMPT } from "./config";

export const MAX_STEPS_PER_RUN = 12;
export const MAX_OUTPUT_TOKENS = 8_192;
export const MAX_TOOL_WRITE_ITEMS = 20;

export type AgentWorkspaceBridge = {
	listPendingPosts: (limit?: number) => {
		posts: Array<{
			lease_id: string;
			id: number;
			mode: "initial" | "force" | "quote_only";
			text?: string;
			quoted_text?: string;
		}>;
		remaining_count: number;
		message?: string;
	};
	writeTranslations: (rawItems: unknown[]) => {
		saved_ids: number[];
		rejected_leases: string[];
		rejected_items: Array<{ index: number; error: string }>;
		remaining_count: number;
	};
	remainingCount: () => number;
};

export function buildTranslationInstructions(opts: {
	translationPrompt: string | null;
	summaryPrompt: string | null;
}): string {
	const transRule = opts.translationPrompt?.trim() || DEFAULT_TRANSLATION_PROMPT;
	const sumRule = opts.summaryPrompt?.trim() || null;

	const lines = [
		"You are a translation agent managing a watchlist workspace.",
		"Workflow:",
		"1. Call list_pending_posts to fetch untranslated posts. Each post includes a unique lease_id.",
		"2. Call write_translations to submit results immediately onto the user's screen, echoing each post's exact lease_id and id.",
		"3. Continue until remaining_count is 0 (or list_pending_posts returns an empty list).",
		"",
		`Translation instructions: ${transRule}`,
		"- If a post has quoted_text, also provide quoted_translated_text.",
		"- If a post has mode='quote_only', only provide quoted_translated_text.",
	];

	if (sumRule) {
		lines.push(
			`- Summary instructions (provide summary_text for non-quote_only posts): ${sumRule}`,
		);
	} else {
		lines.push("- Do not generate summary_text.");
	}

	return lines.join("\n");
}

const writeTranslationsSchema = jsonSchema<{ items: unknown[] }>(
	{
		type: "object",
		properties: {
			items: {
				type: "array",
				minItems: 1,
				maxItems: MAX_TOOL_WRITE_ITEMS,
				description: "Translated posts to write immediately to the screen.",
				items: {
					type: "object",
					properties: {
						lease_id: {
							type: "string",
							description: "Exact lease_id returned by list_pending_posts.",
						},
						id: {
							type: "integer",
							description: "Exact post id returned by list_pending_posts.",
						},
						translated_text: {
							type: ["string", "null"],
							description: "Translated main post text (required unless mode is quote_only).",
						},
						quoted_translated_text: {
							type: ["string", "null"],
							description: "Translated quoted/referenced post text when quoted_text was provided.",
						},
						summary_text: {
							type: ["string", "null"],
							description: "Optional summary when summary instructions are active.",
						},
					},
					required: ["lease_id", "id"],
				},
			},
		},
		required: ["items"],
	},
	{
		validate: (value) => {
			if (!value || typeof value !== "object" || Array.isArray(value)) {
				return { success: false, error: new Error("write_translations input must be an object") };
			}
			const items = (value as { items?: unknown }).items;
			if (!Array.isArray(items) || items.length < 1 || items.length > MAX_TOOL_WRITE_ITEMS) {
				return {
					success: false,
					error: new Error(`items must be an array of 1–${MAX_TOOL_WRITE_ITEMS} entries`),
				};
			}
			return { success: true, value: { items } };
		},
	},
);

export async function runTranslationAgent(opts: {
	model: LanguageModel;
	workspace: AgentWorkspaceBridge;
	translationPrompt: string | null;
	summaryPrompt: string | null;
	abortSignal?: AbortSignal;
	maxSteps?: number;
	maxOutputTokens?: number;
}): Promise<void> {
	const tools = {
		list_pending_posts: tool({
			description: "Lease the next batch of pending posts from the watchlist workspace.",
			inputSchema: z.object({
				limit: z.number().int().min(1).max(12).optional(),
			}),
			execute: async ({ limit }) => opts.workspace.listPendingPosts(limit),
		}),
		write_translations: tool({
			description:
				"Write translated posts live onto the screen and queue them for cloud persistence.",
			inputSchema: writeTranslationsSchema,
			execute: async ({ items }) => opts.workspace.writeTranslations(items),
		}),
	};

	const agent = new ToolLoopAgent({
		model: opts.model,
		instructions: buildTranslationInstructions({
			translationPrompt: opts.translationPrompt,
			summaryPrompt: opts.summaryPrompt,
		}),
		tools,
		toolCallConcurrency: 1,
		maxRetries: 1,
		maxOutputTokens: opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
		stopWhen: [
			isStepCount(opts.maxSteps ?? MAX_STEPS_PER_RUN),
			() => opts.workspace.remainingCount() === 0,
		],
	});

	await agent.generate({
		prompt: "Translate all pending posts in this workspace using the available tools.",
		abortSignal: opts.abortSignal,
	});
}
