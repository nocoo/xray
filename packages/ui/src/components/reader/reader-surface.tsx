import { LayerCard } from "@nocoo/basalt";
import type { ReactNode, RefObject } from "react";

import type { ReaderPreferences } from "./use-reader-preferences";

export function ReaderSurface({
	isMobile,
	preferences,
	documentRef,
	ariaLabel = "Article content",
	busy = false,
	wrapArticle = true,
	afterArticle,
	children,
}: {
	isMobile: boolean;
	preferences: ReaderPreferences;
	documentRef?: RefObject<HTMLDivElement | null>;
	ariaLabel?: string;
	busy?: boolean;
	wrapArticle?: boolean;
	afterArticle?: ReactNode;
	children: ReactNode;
}) {
	const inner = (
		<div className="channel-detail">
			<div
				ref={documentRef}
				role="document"
				aria-label={ariaLabel}
				tabIndex={-1}
				className="channel-document"
				data-full-width={preferences.fullWidth}
				aria-busy={busy}
			>
				{wrapArticle ? (
					<article
						className={`channel-prose${preferences.sans ? " channel-sans" : ""}`}
						style={{ fontSize: preferences.size }}
					>
						{children}
					</article>
				) : (
					children
				)}
				{afterArticle}
			</div>
		</div>
	);

	return isMobile ? (
		<div className="channel-reading-panel">{inner}</div>
	) : (
		<LayerCard outlined padding="none" className="channel-reading-panel">
			{inner}
		</LayerCard>
	);
}
