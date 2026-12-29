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
type Positions = Map<HTMLElement, DOMRect>;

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

/** Snapshot before React removes a card, then slide the survivors into place. */
export class AnimatedCardList extends Component<Props, unknown, Positions | null> {
	private container = createRef<HTMLDivElement>();
	private animations = new Set<Animation>();
	private resizeObserver: ResizeObserver | undefined;
	private masonryRaf: number | null = null;
	private observedKeys: string[] = [];

	/** Keep DOM/date order while packing cards into the next available grid slot. */
	private layoutMasonry = () => {
		this.masonryRaf = null;
		const container = this.container.current;
		if (!container || !this.props.masonry) return;
		const gap = Number.parseFloat(getComputedStyle(container).columnGap) || 0;
		const sizes = Array.from(container.children, (child) => {
			const card = (child.firstElementChild ?? child) as HTMLElement;
			return { item: child as HTMLElement, span: Math.max(1, Math.ceil(card.offsetHeight + gap)) };
		});
		for (const { item, span } of sizes) {
			const next = `span ${span}`;
			if (item.style.gridRowEnd !== next) {
				item.style.gridRowEnd = next;
			}
		}
	};

	private scheduleMasonry = () => {
		if (this.masonryRaf !== null) return;
		this.masonryRaf = requestAnimationFrame(this.layoutMasonry);
	};

	private observeMasonry(force = false) {
		if (!this.props.masonry) {
			this.resizeObserver?.disconnect();
			this.observedKeys = [];
			return;
		}
		const nextKeys = extractChildKeys(this.props.children);
		if (!force && keysEqual(this.observedKeys, nextKeys)) return;
		this.observedKeys = nextKeys;
		this.resizeObserver?.disconnect();
		this.resizeObserver ??= new ResizeObserver(this.scheduleMasonry);
		for (const child of this.container.current?.children ?? []) {
			this.resizeObserver.observe(child.firstElementChild ?? child);
		}
		this.layoutMasonry();
	}

	override componentDidMount() {
		this.observeMasonry(true);
	}

	private measure(): Positions {
		return new Map(
			Array.from(this.container.current?.children ?? [], (child) => [
				child as HTMLElement,
				(child.firstElementChild ?? child).getBoundingClientRect(),
			]),
		);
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
		return this.measure();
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
		this.stopAnimations();
		for (const [element, destination] of this.measure()) {
			const origin = snapshot.get(element);
			if (!origin) continue;
			const x = origin.left - destination.left;
			const y = origin.top - destination.top;
			if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
			const animation = element.animate(
				[{ transform: `translate(${x}px, ${y}px)` }, { transform: "translate(0, 0)" }],
				{ duration: 400, easing: CARD_MOTION_EASING, fill: "both" },
			);
			animation.id = "card-reflow";
			this.animations.add(animation);
			void animation.finished
				.catch(() => {})
				.finally(() => {
					animation.cancel();
					this.animations.delete(animation);
				});
		}
	}

	private stopAnimations() {
		for (const animation of this.animations) animation.cancel();
		this.animations.clear();
	}

	override componentWillUnmount() {
		if (this.masonryRaf !== null) {
			cancelAnimationFrame(this.masonryRaf);
			this.masonryRaf = null;
		}
		this.resizeObserver?.disconnect();
		this.stopAnimations();
	}

	override render() {
		const { children, itemClassName, className, masonry, ...props } = this.props;
		return (
			<div
				{...props}
				ref={this.container}
				className={cn(className, masonry && "auto-rows-[1px] items-start gap-y-0")}
			>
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
