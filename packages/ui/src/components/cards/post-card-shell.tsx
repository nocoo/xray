import { LayerCard } from "@nocoo/basalt";
import type { SourceType } from "@xray/shared";
import { type ReactNode, type Ref, useCallback, useState } from "react";

import type { TweetMetrics } from "@/lib/tweet-types";
import { cn } from "@/lib/utils";
import { canSaveToZheto, postZhetoSave, type ZhetoSaveState } from "@/lib/zheto-save";

import { type PostFooterDetails, WatchlistCardFooter } from "./watchlist-card-footer";

export function usePostCardActions({
	saveUrl,
	saveNote,
}: {
	saveUrl?: string | null;
	saveNote: string;
}) {
	const [zhetoStatus, setZhetoStatus] = useState<ZhetoSaveState>("idle");

	const save = useCallback(async () => {
		if (!canSaveToZheto(saveUrl) || zhetoStatus === "saving" || zhetoStatus === "saved") return;
		setZhetoStatus("saving");
		const res = await postZhetoSave({ url: saveUrl, note: saveNote });
		if (res.ok) {
			setZhetoStatus("saved");
		} else {
			setZhetoStatus("error");
			setTimeout(() => setZhetoStatus("idle"), 3000);
		}
	}, [saveUrl, zhetoStatus, saveNote]);

	return {
		zhetoStatus,
		canSave: canSaveToZheto(saveUrl),
		save,
	};
}

export function PostCardShell({
	cardRef,
	sourceType,
	className,
	"data-testid": testId,
	children,
	beforeActionBar,
	showFooter = true,
	url,
	metrics,
	details,
	save,
	onOpenDetail,
	onRemove,
}: {
	cardRef?: Ref<HTMLDivElement>;
	sourceType: SourceType;
	className?: string;
	"data-testid"?: string;
	children: ReactNode;
	beforeActionBar?: ReactNode;
	showFooter?: boolean;
	url?: string | null;
	metrics?: TweetMetrics;
	details?: PostFooterDetails;
	save?: { state: ZhetoSaveState; onClick: () => void };
	onOpenDetail?: (opener: HTMLElement) => void;
	onRemove?: () => void;
}) {
	return (
		<LayerCard
			ref={cardRef}
			data-testid={testId}
			data-source-type={sourceType}
			padding="none"
			outlined
			className={cn("group flex min-w-0 flex-col", className)}
		>
			<LayerCard.Body className="space-y-2">{children}</LayerCard.Body>

			{beforeActionBar}

			{showFooter && (
				<WatchlistCardFooter
					url={url}
					metrics={metrics}
					details={details}
					save={save}
					onOpenDetail={onOpenDetail}
					onRemove={onRemove}
				/>
			)}
		</LayerCard>
	);
}
