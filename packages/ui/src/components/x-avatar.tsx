import { Avatar, AvatarFallback, AvatarImage } from "@nocoo/basalt";
import { useEffect, useRef, useState } from "react";

import { normalizeXHandle, proxyMediaUrl, xAvatarUrl } from "@/api/media";

export function XAvatar({
	avatarUrl,
	handle,
	alt,
	fallback,
	className,
	fallbackClassName,
	lazy = false,
}: {
	avatarUrl?: string | null;
	handle?: string | null;
	alt: string;
	fallback: string;
	className?: string;
	fallbackClassName?: string;
	lazy?: boolean;
}) {
	const cleanUrl = avatarUrl?.trim() || null;
	const validHandle = normalizeXHandle(handle);
	const needsLazy = lazy && !cleanUrl && Boolean(validHandle);
	const [failedPrimary, setFailedPrimary] = useState(false);
	const [visible, setVisible] = useState(
		() => !needsLazy || typeof IntersectionObserver === "undefined",
	);
	const rootRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		setFailedPrimary(false);
		if (!needsLazy || typeof IntersectionObserver === "undefined") {
			setVisible(true);
		}
	}, [cleanUrl, validHandle, needsLazy]);

	useEffect(() => {
		if (!needsLazy || visible || typeof IntersectionObserver === "undefined") return;
		const el = rootRef.current;
		if (!el) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					setVisible(true);
					io.disconnect();
				}
			},
			{ rootMargin: "200px 0px" },
		);
		io.observe(el);
		return () => io.disconnect();
	}, [needsLazy, visible]);

	const src =
		cleanUrl && !failedPrimary
			? proxyMediaUrl(cleanUrl)
			: validHandle && (visible || failedPrimary)
				? xAvatarUrl(validHandle, { refresh: failedPrimary })
				: undefined;

	return (
		<Avatar ref={rootRef} className={className}>
			{src && (
				<AvatarImage
					src={src}
					alt={alt}
					className="object-cover [dynamic-range-limit:standard]"
					onLoadingStatusChange={(status) => {
						if (status === "error" && cleanUrl && !failedPrimary && validHandle) {
							setFailedPrimary(true);
						}
					}}
				/>
			)}
			<AvatarFallback className={fallbackClassName}>{fallback}</AvatarFallback>
		</Avatar>
	);
}
