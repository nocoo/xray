import {
	Children,
	Component,
	type ComponentPropsWithoutRef,
	createRef,
	isValidElement,
	type ReactNode,
} from "react";

import { canAnimate, CARD_MOTION_EASING } from "@/lib/motion";
import { cn } from "@/lib/utils";

export const POST_FEED_GRID_CLASS =
	"grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-basalt-layout-sm";

type Props = ComponentPropsWithoutRef<"div"> & { itemClassName?: string; masonry?: boolean };
type Point = { x: number; y: number; top: number; bottom: number };
type Positions = Map<HTMLElement, Point>;
type FlipEntry = { anim: Animation; destX: number; destY: number };
type HeightEntry = { anim: Animation; targetHeight: number };

const REFLOW_DURATION_MS = 280;

function extractChildKeys(children: ReactNode): string[] {
	const keys: string[] = [];
	Children.forEach(children, (child, index) => {
		if (child === null || child === undefined || typeof child === "boolean") return;
		keys.push(isValidElement(child) && child.key != null ? String(child.key) : String(index));
	});
	return keys;
}

function keysEqual(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

/** Snapshot before layout/removal changes, then smoothly glide shifted cards into place. */
export class AnimatedCardList extends Component<Props, unknown, Positions | null> {
	private container = createRef<HTMLDivElement>();
	// Zero-height width sentinel lets ResizeObserver track container width without re-triggering on grid height changes.
	private widthSentinel = createRef<HTMLDivElement>();
	private flipAnimations = new Map<HTMLElement, FlipEntry>();
	private heightAnimations = new Map<HTMLElement, HeightEntry>();
	private lastHeights = new Map<HTMLElement, number>();
	private resizeObserver: ResizeObserver | undefined;
	private observedKeys: string[] = [];
	private lastContainerWidth = 0;
	private hasLaidOut = false;
	private isLayingOut = false;

	private getLayoutItems(): HTMLElement[] {
		const container = this.container.current;
		if (!container) return [];
		const items: HTMLElement[] = [];
		for (const child of container.children) {
			if (child instanceof HTMLElement && child.hasAttribute("data-card-layout-item")) {
				items.push(child);
			}
		}
		return items;
	}

	private measureVisualPositions(): Positions {
		const container = this.container.current;
		const positions: Positions = new Map();
		if (!container) return positions;
		const containerRect = container.getBoundingClientRect();
		const originLeft = containerRect.left + container.clientLeft;
		const originTop = containerRect.top + container.clientTop;
		for (const item of this.getLayoutItems()) {
			const rect = item.getBoundingClientRect();
			positions.set(item, {
				x: rect.left - originLeft,
				y: rect.top - originTop,
				top: rect.top,
				bottom: rect.bottom,
			});
		}
		return positions;
	}

	private playFlip(snapshot: Positions, duration = REFLOW_DURATION_MS, preserveUnchanged = false) {
		const container = this.container.current;
		if (!container) return;
		const viewHeight = typeof window !== "undefined" ? window.innerHeight : 1000;
		const containerRect = container.getBoundingClientRect();
		const originTop = containerRect.top + container.clientTop;

		for (const item of this.getLayoutItems()) {
			const origin = snapshot.get(item);
			if (!origin) continue;
			const destX = item.offsetLeft;
			const destY = item.offsetTop;

			const existing = this.flipAnimations.get(item);
			if (
				preserveUnchanged &&
				existing &&
				Math.abs(existing.destX - destX) < 0.5 &&
				Math.abs(existing.destY - destY) < 0.5
			) {
				continue;
			}
			if (existing) {
				existing.anim.cancel();
				this.flipAnimations.delete(item);
			}

			const dx = origin.x - destX;
			const dy = origin.y - destY;
			if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

			// Skip offscreen cards far outside the viewport to keep long feeds at 60fps.
			const destTopViewport = originTop + destY;
			const destBottomViewport = destTopViewport + (origin.bottom - origin.top);
			const farAbove = origin.bottom < -400 && destBottomViewport < -400;
			const farBelow = origin.top > viewHeight + 600 && destTopViewport > viewHeight + 600;
			if (farAbove || farBelow) continue;

			const anim = item.animate(
				[{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "translate(0, 0)" }],
				{ duration, easing: CARD_MOTION_EASING, fill: "both" },
			);
			anim.id = "card-reflow";
			this.flipAnimations.set(item, { anim, destX, destY });
			void anim.finished
				.catch(() => {})
				.finally(() => {
					if (this.flipAnimations.get(item)?.anim !== anim) return;
					anim.cancel();
					this.flipAnimations.delete(item);
				});
		}
	}

	/** Keep DOM/date order while packing cards into masonry slots with synchronized height + FLIP reflow. */
	private layoutMasonry = (allowFlip = false) => {
		if (this.isLayingOut) return;
		const container = this.container.current;
		if (!container || !this.props.masonry) return;

		this.isLayingOut = true;
		try {
			const containerWidth = container.clientWidth;
			const widthChanged =
				this.lastContainerWidth > 0 && Math.abs(containerWidth - this.lastContainerWidth) > 0.5;
			this.lastContainerWidth = containerWidth;

			if (widthChanged) {
				this.stopAnimations();
			}

			const gap = Number.parseFloat(getComputedStyle(container).columnGap) || 0;
			const items = this.getLayoutItems();
			const sizes = items.map((item) => {
				const card = (item.firstElementChild ?? item) as HTMLElement;
				const activeHeight = this.heightAnimations.get(card);
				const height = activeHeight
					? activeHeight.targetHeight
					: card.getBoundingClientRect().height || card.offsetHeight;
				return {
					item,
					card,
					height,
					span: Math.max(1, Math.ceil(height + gap)),
				};
			});

			let anyChanged = false;
			for (const { item, span } of sizes) {
				if (item.style.gridRowEnd !== `span ${span}`) {
					anyChanged = true;
					break;
				}
			}
			if (!anyChanged) {
				for (const { card, height } of sizes) {
					if (!this.heightAnimations.has(card)) {
						this.lastHeights.set(card, height);
					}
				}
				this.hasLaidOut = true;
				return;
			}

			const shouldAnimate = allowFlip && this.hasLaidOut && !widthChanged && canAnimate(container);
			const before = shouldAnimate ? this.measureVisualPositions() : null;

			for (const { item, span } of sizes) {
				const next = `span ${span}`;
				if (item.style.gridRowEnd !== next) {
					item.style.gridRowEnd = next;
				}
			}

			const viewHeight = typeof window !== "undefined" ? window.innerHeight : 1000;
			for (const { item, card, height } of sizes) {
				const prevHeight = this.lastHeights.get(card);
				this.lastHeights.set(card, height);
				if (
					!shouldAnimate ||
					prevHeight === undefined ||
					this.heightAnimations.has(card) ||
					Math.abs(height - prevHeight) < 0.5
				) {
					continue;
				}
				const origin = before?.get(item);
				const offscreen = origin && (origin.bottom < -400 || origin.top > viewHeight + 600);
				if (offscreen) continue;

				const anim = card.animate([{ height: `${prevHeight}px` }, { height: `${height}px` }], {
					duration: REFLOW_DURATION_MS,
					easing: CARD_MOTION_EASING,
					fill: "both",
				});
				anim.id = "card-height";
				this.resizeObserver?.unobserve(card);
				this.heightAnimations.set(card, { anim, targetHeight: height });
				void anim.finished
					.catch(() => {})
					.finally(() => {
						if (this.heightAnimations.get(card)?.anim !== anim) return;
						anim.cancel();
						this.heightAnimations.delete(card);
						if (this.props.masonry && card.isConnected) {
							this.resizeObserver?.observe(card);
							const settledHeight = card.getBoundingClientRect().height || card.offsetHeight;
							if (Math.abs(settledHeight - height) > 0.5) {
								this.layoutMasonry(true);
							}
						}
					});
			}

			this.hasLaidOut = true;

			if (before) {
				this.playFlip(before, REFLOW_DURATION_MS, true);
			}
		} finally {
			this.isLayingOut = false;
		}
	};

	private handleResize = () => {
		this.layoutMasonry(true);
	};

	private observeMasonry(force = false) {
		if (!this.props.masonry) {
			this.resizeObserver?.disconnect();
			this.stopAnimations();
			this.lastHeights.clear();
			this.observedKeys = [];
			this.hasLaidOut = false;
			this.lastContainerWidth = 0;
			return;
		}
		const nextKeys = extractChildKeys(this.props.children);
		if (!force && keysEqual(this.observedKeys, nextKeys)) return;
		this.observedKeys = nextKeys;
		this.resizeObserver?.disconnect();
		this.resizeObserver ??= new ResizeObserver(this.handleResize);

		const activeCards = new Set<HTMLElement>();
		const sentinel = this.widthSentinel.current;
		if (sentinel) this.resizeObserver.observe(sentinel);
		for (const item of this.getLayoutItems()) {
			const card = (item.firstElementChild ?? item) as HTMLElement;
			activeCards.add(card);
			if (!this.heightAnimations.has(card)) {
				this.resizeObserver.observe(card);
			}
		}
		for (const [card, { anim }] of this.heightAnimations) {
			if (!activeCards.has(card)) {
				anim.cancel();
				this.heightAnimations.delete(card);
			}
		}
		for (const card of this.lastHeights.keys()) {
			if (!activeCards.has(card)) this.lastHeights.delete(card);
		}
		this.layoutMasonry(false);
	}

	override componentDidMount() {
		this.observeMasonry(true);
	}

	override getSnapshotBeforeUpdate(previous: Props): Positions | null {
		if (
			previous.className !== this.props.className ||
			!this.container.current ||
			!canAnimate(this.container.current) ||
			keysEqual(extractChildKeys(previous.children), extractChildKeys(this.props.children))
		) {
			return null;
		}
		return this.measureVisualPositions();
	}

	override componentDidUpdate(previous: Props, _state: unknown, snapshot: Positions | null) {
		const listChanged = !keysEqual(
			extractChildKeys(previous.children),
			extractChildKeys(this.props.children),
		);
		if (listChanged || previous.masonry !== this.props.masonry) {
			this.observeMasonry(previous.masonry !== this.props.masonry);
		}
		if (!snapshot) return;
		this.playFlip(snapshot, 360, false);
	}

	private stopAnimations() {
		for (const { anim } of this.flipAnimations.values()) anim.cancel();
		this.flipAnimations.clear();
		for (const [card, { anim }] of this.heightAnimations) {
			anim.cancel();
			if (this.props.masonry && card.isConnected) {
				this.resizeObserver?.observe(card);
			}
		}
		this.heightAnimations.clear();
	}

	override componentWillUnmount() {
		this.resizeObserver?.disconnect();
		this.stopAnimations();
		this.lastHeights.clear();
	}

	override render() {
		const { children, itemClassName, className, masonry, ...props } = this.props;
		return (
			<div
				{...props}
				ref={this.container}
				className={cn("relative", className, masonry && "auto-rows-[1px] items-start gap-y-0")}
			>
				{masonry ? (
					<div
						ref={this.widthSentinel}
						aria-hidden="true"
						className="pointer-events-none absolute inset-x-0 top-0 h-0"
					/>
				) : null}
				{Children.map(children, (child) => {
					const key = isValidElement(child) && child.key != null ? child.key : undefined;
					return (
						<div
							key={key}
							className={cn("min-w-0 [contain:layout_style]", itemClassName)}
							data-card-layout-item=""
						>
							{child}
						</div>
					);
				})}
			</div>
		);
	}
}
