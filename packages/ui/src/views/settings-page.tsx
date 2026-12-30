import { Button, Field, Input, LayerCard } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import { Save, Settings2, UserRound } from "@nocoo/basalt/icons";
import { useEffect, useMemo } from "react";

import * as settingsApi from "@/api/settings";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { FormSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { createSettingsVm } from "@/viewmodels/settings-vm";
import { useVm } from "@/viewmodels/use-vm";

export function SettingsPage() {
	usePageBreadcrumbs([{ label: "Settings" }]);
	const accountVm = useMemo(() => createSettingsVm(settingsApi), []);
	const account = useVm(accountVm);
	useUnsavedDraft(accountVm.isDirty());

	useEffect(() => {
		void accountVm.load();
	}, [accountVm]);

	return (
		<div className="min-w-0 space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Settings2} tone="neutral">
						Settings
					</SectionLabel>
				}
				description="Account preferences."
			/>

			<SectionRule id="account" title={<SectionLabel icon={UserRound}>Account</SectionLabel>}>
				{account.error && <Banner tone="danger" size="sm" description={account.error} />}
				{account.saved && <Banner tone="neutral" size="sm" description="Saved." />}
				<LayerCard padding="none">
					<LayerCard.Body className="space-y-basalt-layout">
						{account.loading ? (
							<FormSkeleton label="Loading account settings" fields={1} />
						) : (
							<>
								{account.email && (
									<p className="text-sm text-basalt-muted-foreground [overflow-wrap:anywhere]">
										Signed in as <span className="text-basalt-foreground">{account.email}</span>
									</p>
								)}
								<form
									className="grid min-w-0 gap-4 sm:grid-cols-2"
									onSubmit={(ev) => {
										ev.preventDefault();
										void accountVm.save();
									}}
								>
									<Field label="Ingest window hours (1–168)">
										<Input
											type="number"
											min={1}
											max={168}
											value={account.windowHours}
											onChange={(e) => accountVm.setWindowHours(Number(e.target.value))}
										/>
									</Field>
									<div className="flex justify-end border-t border-basalt-border pt-4 sm:col-span-2">
										<Button type="submit" size="sm" disabled={account.loading}>
											<Save className="size-4" strokeWidth={1.5} aria-hidden="true" />
											Save window
										</Button>
									</div>
								</form>
							</>
						)}
					</LayerCard.Body>
				</LayerCard>
			</SectionRule>
		</div>
	);
}
