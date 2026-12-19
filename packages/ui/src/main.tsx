import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
import "./index.css";
import { initializeEnvironment } from "./lib/environment";

const root = document.getElementById("root");
if (!root) {
	throw new Error("Root element not found");
}

initializeEnvironment()
	.then(() => {
		createRoot(root).render(
			<StrictMode>
				<App />
			</StrictMode>,
		);
	})
	.catch((error: unknown) => {
		root.setAttribute("role", "alert");
		root.textContent = error instanceof Error ? error.message : "Application initialization failed";
	});
