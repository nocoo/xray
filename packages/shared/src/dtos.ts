import type { ItemPreview } from "./article-links.js";
import type { Tag } from "./channels.js";
import type { SourceType } from "./source.js";

export type ColoredTag = Tag & { color: string };

export type WatchlistDto = {
	id: number;
	name: string;
	description: string | null;
	icon: string;
	translateEnabled: boolean;
	createdAtMs: number;
	memberCount: number;
};

export type MemberDto = {
	id: number;
	watchlistId: number;
	sourceType: SourceType;
	externalAuthorId: string | null;
	handle: string;
	displayName: string | null;
	avatarUrl?: string | null;
	note: string | null;
	addedAtMs: number;
	tags: ColoredTag[];
};

export type ItemDto = {
	id: number;
	watchlistId: number;
	sourceType: SourceType;
	externalId: string;
	memberId: number | null;
	authorUsername: string | null;
	title: string | null;
	text: string;
	createdAtMs: number;
	ingestedAtMs: number;
	payload: unknown;
	aiStatus: string;
	translatedText: string | null;
	quotedTranslatedText?: string | null;
	summaryText: string | null;
	translationError: string | null;
	preview?: ItemPreview | null;
};

export type GroupDto = {
	id: number;
	name: string;
	description: string | null;
	icon: string;
	createdAtMs: number;
	memberCount: number;
};

export type GroupMemberDto = {
	id: number;
	groupId: number;
	sourceType: SourceType;
	externalAuthorId: string | null;
	handle: string;
	displayName: string | null;
	addedAtMs: number;
};

export type IngestLogDto = {
	id: number;
	watchlistId: number;
	attempted: number;
	accepted: number;
	deduped: number;
	rejected: number;
	errorsJson: string | null;
	createdAtMs: number;
};

export type AiConfigPublic = {
	provider: string;
	model: string | null;
	baseUrl: string | null;
	apiKeyMasked: string;
	hasApiKey: boolean;
	apiKeyKeyVersion: number;
	translationPrompt: string | null;
	summaryPrompt: string | null;
	updatedAtMs: number;
};

export type ZhetoSettingsPublic = {
	configured: boolean;
	webhookUrlMasked: string;
	folder: string | null;
	updatedAtMs: number | null;
};
