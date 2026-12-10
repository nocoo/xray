import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "xray",
		compatibilityDate: "2026-08-08",
		entrypoint: "src/index.ts",
		workersDev: false,
		previewUrls: false,
		observability: {
			enabled: true,
			headSamplingRate: 1,
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: true,
		},
		domains: ["xray.hexly.ai", "xray-ingest.worker.hexly.ai"],
		env: {
			ENVIRONMENT: bindings.text("production"),
			DB: bindings.d1({
				name: "xray-db",
				id: "af2cbf2a-da14-4fd1-ab45-0f996ef09437",
			}),
			XRAY_INGEST_RL: bindings.rateLimit({
				namespace: "1001",
				simple: {
					limit: 60,
					period: 60,
				},
			}),
			ASSETS: bindings.assets(),
		},
	},
});
