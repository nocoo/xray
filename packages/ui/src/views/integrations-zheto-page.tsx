import { Button, Field, Input, LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { SensitiveInput } from "@nocoo/basalt/components/sensitive-input";
import { Bookmark, Save, Webhook } from "@nocoo/basalt/icons";
import { useEffect, useMemo } from "react";

import * as zhetoApi from "@/api/zheto";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { FormSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { useVm } from "@/viewmodels/use-vm";
import { createZhetoSettingsVm } from "@/viewmodels/zheto-settings-vm";

export function IntegrationsZhetoPage() {
	usePageBreadcrumbs([{ label: "Integrations" }, { label: "zhe.to" }]);
	const vm = useMemo(() => createZhetoSettingsVm(zhetoApi), []);
	const { settings, webhookUrl, folder, error, loading } = useVm(vm);
	useUnsavedDraft(vm.isDirty());

	useEffect(() => {
		void vm.load();
	}, [vm]);

	return (
		<div className="space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Bookmark} tone="green">
						zhe.to
					</SectionLabel>
				}
				description="Save posts to zhe.to."
			/>

			{error && <Banner role="alert" tone="danger" size="sm" description={error} />}
			<LayerCard className="max-w-lg">
				<LayerCard.Header divided>
					<LayerCard.Title asChild>
						<h2>
							<SectionLabel icon={Webhook} tone="green">
								Bookmark delivery
							</SectionLabel>
						</h2>
					</LayerCard.Title>
				</LayerCard.Header>
				<LayerCard.Body className="space-y-basalt-layout">
					{loading && !settings ? (
						<FormSkeleton
							label="Loading integration settings"
							className="grid min-w-0 grid-cols-1 gap-3"
						/>
					) : (
						<>
							<p className="text-sm text-basalt-muted-foreground">
								Status:{" "}
								{settings?.configured
									? `configured (${settings.webhookUrlMasked})`
									: "not configured"}
							</p>
							<form
								className="space-y-3"
								onSubmit={async (ev) => {
									ev.preventDefault();
									if (await vm.save()) {
										toast.success("zhe.to settings saved");
									}
								}}
							>
								<Field label="Webhook URL">
									<SensitiveInput
										value={webhookUrl}
										onChange={(e) => vm.setWebhookUrl(e.target.value)}
										placeholder={
											settings?.configured
												? "leave blank to keep"
												: "https://zhe.to/api/link/create/<uuid>"
										}
										autoComplete="off"
										revealLabel="Show webhook URL"
										hideLabel="Hide webhook URL"
									/>
								</Field>
								<Field label="Default folder (optional)">
									<Input
										value={folder}
										onChange={(e) => vm.setFolder(e.target.value)}
										placeholder="leave empty for zhe.to default"
										maxLength={50}
									/>
								</Field>
								<Button type="submit" size="sm">
									<Save className="size-4" strokeWidth={1.5} aria-hidden="true" />
									Save
								</Button>
							</form>
						</>
					)}
				</LayerCard.Body>
			</LayerCard>
		</div>
	);
}
