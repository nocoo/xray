export const POST_TEXT_CLAMP_LINES = 6;
export const PURE_TEXT_CLAMP_LINES = 20;
export const QUOTED_TEXT_CLAMP_LINES = 3;
export const LONG_ARTICLE_CHAR_THRESHOLD = 1200;

export function shouldOpenTextInDialog(opts: {
	text: string;
	truncated?: boolean;
	isArticle?: boolean;
}): boolean {
	if (opts.truncated || opts.isArticle) return true;
	return opts.text.trim().length >= LONG_ARTICLE_CHAR_THRESHOLD;
}

export function parseLineHeightPx(lineHeight: string, fontSizePx: number): number {
	const fallback = fontSizePx > 0 ? fontSizePx * 1.625 : 0;
	if (lineHeight.endsWith("px")) {
		const n = Number.parseFloat(lineHeight);
		return Number.isFinite(n) && n > 0 ? n : fallback;
	}
	const n = Number.parseFloat(lineHeight);
	if (Number.isFinite(n) && n > 0) return n * Math.max(fontSizePx, 0);
	return fallback;
}

export function resolveClampMaxHeight(lineHeightPx: number, lines: number): number {
	if (!Number.isFinite(lineHeightPx) || lineHeightPx <= 0) return 0;
	if (!Number.isFinite(lines) || lines <= 0) return 0;
	return lineHeightPx * lines;
}

export function textBlockOverflows(scrollHeight: number, maxHeight: number): boolean {
	if (!Number.isFinite(scrollHeight) || !Number.isFinite(maxHeight) || maxHeight <= 0) {
		return false;
	}
	return scrollHeight > maxHeight + 1;
}
