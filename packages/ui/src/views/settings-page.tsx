import { Button, Field, Input, LayerCard, toast } from "@nocoo/basalt";
import { Banner } from "@nocoo/basalt/components/banner";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@nocoo/basalt/components/select";
import { SensitiveInput } from "@nocoo/basalt/components/sensitive-input";
import { Textarea } from "@nocoo/basalt/components/textarea";
import { Bot, PlugZap, RefreshCw, Save, Settings2, UserRound } from "@nocoo/basalt/icons";
import { useEffect, useMemo } from "react";

import * as settingsApi from "@/api/settings";
import { usePageBreadcrumbs } from "@/components/layout/breadcrumbs-context";
import { FormSkeleton } from "@/components/loading-skeletons";
import { SectionLabel } from "@/components/section-label";
import { useUnsavedDraft } from "@/hooks/use-unsaved-draft";
import { cn } from "@/lib/utils";
import { DEFAULT_MAGPIE_ORIGIN, DEFAULT_TRANSLATION_PROMPT } from "@/translator";
import { createMagpieSettingsVm } from "@/viewmodels/magpie-settings-vm";
import { createSettingsVm } from "@/viewmodels/settings-vm";
import { useVm } from "@/viewmodels/use-vm";

export function SettingsPage() {
	usePageBreadcrumbs([{ label: "Settings" }]);
	const accountVm = useMemo(() => createSettingsVm(settingsApi), []);
	const magpieVm = useMemo(() => createMagpieSettingsVm({ storage: window.localStorage }), []);
	const account = useVm(accountVm);
	const magpie = useVm(magpieVm);
	useUnsavedDraft(accountVm.isDirty() || magpieVm.isDirty());

	useEffect(() => {
		void accountVm.load();
		magpieVm.load();
		return () => {
			magpieVm.dispose();
		};
	}, [accountVm, magpieVm]);

	const onSaveAccount = async (ev: React.FormEvent) => {
		ev.preventDefault();
		if (await accountVm.save()) {
			toast.success("Account & prompt settings saved");
		}
	};

	const onSaveMagpie = (ev: React.FormEvent) => {
		ev.preventDefault();
		if (magpieVm.save()) {
			toast.success("Local Magpie settings saved");
		}
	};

	const onRefreshGroups = async () => {
		if (await magpieVm.refreshGroups()) {
			const count = magpieVm.getState().groups.length;
			toast.success(`Loaded ${count} model group${count === 1 ? "" : "s"}`);
		}
	};

	const onTestMagpie = async () => {
		const ok = await magpieVm.testConnection();
		const msg = magpieVm.getState().testMsg;
		if (ok && msg) {
			toast.success(msg);
		}
	};

	return (
		<div className="min-w-0 space-y-basalt-layout-lg">
			<PageHeader
				title={
					<SectionLabel icon={Settings2} tone="neutral">
						Settings
					</SectionLabel>
				}
				description="Account preferences, cloud translation prompts, and local Magpie gateway."
			/>

			<SectionRule
				id="account"
				title={<SectionLabel icon={UserRound}>Account &amp; Prompts</SectionLabel>}
			>
				{account.error && (
					<Banner role="alert" tone="danger" size="sm" description={account.error} />
				)}
				<LayerCard padding="none">
					<LayerCard.Body className="space-y-basalt-layout">
						{account.loading ? (
							<FormSkeleton label="Loading account settings" fields={1} paragraphs={2} />
						) : (
							<>
								{account.email && (
									<p className="text-sm text-basalt-muted-foreground [overflow-wrap:anywhere]">
										Signed in as <span className="text-basalt-foreground">{account.email}</span>
									</p>
								)}
								<form
									className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"
									onSubmit={(ev) => void onSaveAccount(ev)}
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
									<Field
										label="Translation prompt"
										hint="Synced in cloud settings. Leave blank to use the default concise prompt."
										className="sm:col-span-2"
									>
										<Textarea
											rows={3}
											value={account.translationPrompt}
											onChange={(e) => accountVm.setTranslationPrompt(e.target.value)}
											placeholder={DEFAULT_TRANSLATION_PROMPT}
										/>
									</Field>
									<Field
										label="Summary prompt (optional)"
										hint="When provided, local translation also writes an AI Insight summary. Leave blank to disable."
										className="sm:col-span-2"
									>
										<Textarea
											rows={3}
											value={account.summaryPrompt}
											onChange={(e) => accountVm.setSummaryPrompt(e.target.value)}
											placeholder="Optional. Leave blank to skip AI Insight summaries."
										/>
									</Field>
									<div className="flex justify-end border-t border-basalt-border pt-4 sm:col-span-2">
										<Button type="submit" size="sm" disabled={account.loading}>
											<Save className="size-4" strokeWidth={1.5} aria-hidden="true" />
											Save account &amp; prompts
										</Button>
									</div>
								</form>
							</>
						)}
					</LayerCard.Body>
				</LayerCard>
			</SectionRule>

			<SectionRule
				id="local-magpie"
				title={
					<SectionLabel icon={Bot} tone="green">
						Local Magpie
					</SectionLabel>
				}
			>
				<LayerCard padding="none">
					<LayerCard.Body className="space-y-basalt-layout">
						<p className="text-xs text-basalt-muted-foreground">
							Stored only in this browser&apos;s local storage and never sent to X-Ray cloud.
							Translations run locally against your Magpie gateway and sync back to D1 in batches.
						</p>
						<form className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={onSaveMagpie}>
							<Field label="Magpie URL">
								<Input
									value={magpie.baseUrl}
									onChange={(e) => magpieVm.patchForm({ baseUrl: e.target.value })}
									placeholder={DEFAULT_MAGPIE_ORIGIN}
								/>
							</Field>
							<Field
								label="Gateway key"
								hint="Create a key in Magpie → Gateway. Browser requests include Origin, so empty or CLI placeholder 'magpie' returns 401."
							>
								<SensitiveInput
									value={magpie.apiKey}
									onChange={(e) => magpieVm.patchForm({ apiKey: e.target.value })}
									placeholder="Magpie gateway key"
									autoComplete="off"
									revealLabel="Show gateway key"
									hideLabel="Hide gateway key"
								/>
							</Field>
							<Field label="Model group" className="sm:col-span-2">
								<div className="flex flex-wrap items-center gap-2">
									<div className="min-w-52 flex-1">
										<Select
											value={magpie.group}
											onValueChange={(value) => magpieVm.patchForm({ group: value })}
										>
											<SelectTrigger aria-label="Model group">
												<SelectValue placeholder="Select model group" />
											</SelectTrigger>
											<SelectContent>
												{magpie.groups.map((g) => (
													<SelectItem key={g} value={g}>
														{g}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									</div>
									<Button
										type="button"
										variant="outline"
										size="md"
										className="shrink-0 whitespace-nowrap"
										disabled={magpie.refreshing || magpie.testing}
										onClick={() => void onRefreshGroups()}
									>
										<RefreshCw
											className={cn("size-4", magpie.refreshing && "animate-spin")}
											strokeWidth={1.5}
											aria-hidden="true"
										/>
										Refresh groups
									</Button>
								</div>
							</Field>

							{((magpie.testOk === false && magpie.testMsg) || magpie.error) && (
								<div className="space-y-2 sm:col-span-2">
									{magpie.testOk === false && magpie.testMsg && (
										<Banner role="alert" tone="danger" size="sm" description={magpie.testMsg} />
									)}
									{magpie.error && (
										<Banner role="alert" tone="danger" size="sm" description={magpie.error} />
									)}
								</div>
							)}

							<div className="flex flex-wrap justify-end gap-2 border-t border-basalt-border pt-4 sm:col-span-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									className="shrink-0 whitespace-nowrap"
									loading={magpie.testing}
									disabled={magpie.testing || magpie.refreshing}
									onClick={() => void onTestMagpie()}
								>
									<PlugZap className="size-4" strokeWidth={1.5} aria-hidden="true" />
									Test connection
								</Button>
								<Button type="submit" size="sm" className="shrink-0 whitespace-nowrap">
									<Save className="size-4" strokeWidth={1.5} aria-hidden="true" />
									Save local Magpie
								</Button>
							</div>
						</form>
					</LayerCard.Body>
				</LayerCard>
			</SectionRule>
		</div>
	);
}
