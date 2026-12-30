import { Button, LayerCard } from "@nocoo/basalt";
import { RefreshCw, TriangleAlert } from "@nocoo/basalt/icons";
import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = {
	resetKey: string;
	onReload?: () => void;
	children: ReactNode;
};

type State = {
	error: Error | null;
};

export class RouteErrorBoundary extends Component<Props, State> {
	override state: State = { error: null };

	static getDerivedStateFromError(error: Error): State {
		return { error };
	}

	override componentDidCatch(_error: Error, _info: ErrorInfo) {
		// Error state is rendered via fallback UI; keep the outer shell mounted.
	}

	override componentDidUpdate(prevProps: Props) {
		if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
			this.setState({ error: null });
		}
	}

	override render() {
		if (this.state.error) {
			const reload = this.props.onReload ?? (() => window.location.reload());
			return (
				<LayerCard outlined className="mx-auto my-8 max-w-md">
					<LayerCard.Empty
						role="alert"
						icon={<TriangleAlert aria-hidden="true" />}
						title="Page failed to load"
						description="A newer app version may be available or the connection was interrupted. Reload to continue."
						action={
							<Button variant="outline" size="sm" onClick={reload}>
								<RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								Reload page
							</Button>
						}
					/>
				</LayerCard>
			);
		}
		return this.props.children;
	}
}

export function RouteLoadingFallback() {
	return (
		<div
			role="status"
			aria-live="polite"
			className="flex min-h-40 items-center justify-center text-xs text-basalt-muted-foreground"
		>
			Loading…
		</div>
	);
}
