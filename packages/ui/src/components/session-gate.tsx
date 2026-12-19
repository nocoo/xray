import { LoadingScreen } from "@nocoo/basalt/components/loading-screen";
import { LoginBadge, LoginProviderButton, LoginScreen } from "@nocoo/basalt/components/login-badge";
import { type ReactNode, useEffect } from "react";

import { MeProvider } from "@/hooks/me-context";
import { useMe } from "@/hooks/use-me";
import { documentTitle, SITE_TITLE } from "@/lib/document-title";

import { EnvironmentSwitch } from "./layout/environment-switch";

function XrayMark({ className }: { className?: string }) {
	return <img src="/logo-80.png" alt="" width={32} height={32} className={className} />;
}

function IdentityBadge({
	title,
	subtitle,
	error,
	statusTone,
	onRetry,
}: {
	title: string;
	subtitle: string;
	error?: string;
	statusTone: "neutral" | "danger";
	onRetry: () => void;
}) {
	return (
		<LoginScreen actions={<EnvironmentSwitch />}>
			<LoginBadge
				brandName="X-Ray"
				brandLogo={<img src="/logo-24.png" alt="" width={16} height={16} />}
				roleLabel="Access"
				mark={
					<img
						src="/logo-80.png"
						alt="X-Ray"
						width={80}
						height={80}
						className="size-12 object-contain"
					/>
				}
				title={title}
				subtitle={subtitle}
				error={error}
				status="Cloudflare Access"
				statusTone={statusTone}
			>
				<LoginProviderButton provider="cloudflare" variant="secondary" onClick={onRetry}>
					Retry
				</LoginProviderButton>
			</LoginBadge>
		</LoginScreen>
	);
}

export function SessionGate({ children }: { children: ReactNode }) {
	const me = useMe();

	useEffect(() => {
		if (me.status === "unauthenticated") document.title = documentTitle("Sign in");
		else if (me.status === "error") document.title = documentTitle("Session error");
		else if (me.status === "loading") document.title = SITE_TITLE;
	}, [me.status]);

	if (me.status === "loading") {
		return <LoadingScreen label="Loading session" mark={<XrayMark className="h-8 w-8" />} />;
	}

	if (me.status === "unauthenticated") {
		return (
			<IdentityBadge
				title="Sign in required"
				subtitle="Sign in with Cloudflare Access"
				error={me.error}
				statusTone="neutral"
				onRetry={me.refresh}
			/>
		);
	}

	if (me.status === "error") {
		return (
			<IdentityBadge
				title="Session error"
				subtitle="Unable to verify your session"
				error={me.error}
				statusTone="danger"
				onRetry={me.refresh}
			/>
		);
	}

	return <MeProvider user={me.user}>{children}</MeProvider>;
}
