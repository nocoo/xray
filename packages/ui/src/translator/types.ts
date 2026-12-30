import type {
	ItemTranslationWriteInput,
	ItemTranslationWriteResult,
	NormalizedTranslationWriteItem,
	SettingsAiPrompts,
	TranslationWriteMode,
} from "@xray/shared";

export type StorageLike = {
	getItem: (key: string) => string | null;
	setItem: (key: string, value: string) => void;
	removeItem: (key: string) => void;
	readonly length?: number;
	key?: (index: number) => string | null;
};

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type MagpieConfig = {
	baseUrl: string;
	apiKey: string;
	group: string;
};

export type MagpieConnectionResult = {
	ok: boolean;
	groups: string[];
	groupFound: boolean;
	latencyMs: number;
	error?: string;
};

export type PromptsStatus = "loading" | "loaded" | "unavailable";

export type PromptsSnapshot = {
	status: PromptsStatus;
	prompts: SettingsAiPrompts;
};

export type TranslatableItem = {
	id: number;
	text: string;
	quotedText: string | null;
	quoteKey?: string | null;
	hasTranslation: boolean;
	contentVersion: number;
	translationVersion: number;
};

export type LiveTranslationSnapshot = {
	itemId: number;
	mutationId: string;
	mode: TranslationWriteMode;
	contentVersion: number;
	translatedText: string | null;
	quotedTranslatedText: string | null;
	summaryText: string | null;
};

export type PutTranslationsFn = (
	items: ItemTranslationWriteInput[],
	opts?: { keepalive?: boolean; signal?: AbortSignal },
) => Promise<ItemTranslationWriteResult>;

export type PersistedMutationRecord = {
	mutationId: string;
	parentMutationId: string | null;
	supersedesMutationIds?: string[];
	tombstone?: true;
	seq: number;
	createdAtMs: number;
	record: NormalizedTranslationWriteItem;
};

export type FlusherEvent =
	| {
			type: "confirmed";
			itemId: number;
			mutationId: string;
			translationVersion: number;
			record: NormalizedTranslationWriteItem;
	  }
	| {
			type: "rejected";
			itemId: number;
			mutationId: string;
			reason: "conflict" | "client_error" | "parent_failed";
	  }
	| {
			type: "error";
			message: string;
			status: number;
			itemIds: number[];
			permanent: boolean;
	  };

export type FlusherSnapshot = {
	pendingCount: number;
	inFlightCount: number;
	lastError: string | null;
};

export type FlushResult = {
	confirmedIds: number[];
	rejectedIds: number[];
	failedIds: number[];
	pendingIds: number[];
};

export type CoordinatorState = {
	running: boolean;
	activeIds: ReadonlySet<number>;
	completedCount: number;
	totalCount: number;
	error: string | null;
	itemErrors: ReadonlyMap<number, string>;
};
