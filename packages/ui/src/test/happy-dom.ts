import { GlobalWindow } from "happy-dom";

const win = new GlobalWindow({ url: "http://localhost:7007/" });

for (const key of Object.getOwnPropertyNames(win)) {
	if (key in globalThis) continue;
	try {
		const desc = Object.getOwnPropertyDescriptor(win, key);
		if (desc) Object.defineProperty(globalThis, key, desc);
	} catch {
		// Ignore non-configurable runtime globals
	}
}

for (const key of [
	"document",
	"navigator",
	"location",
	"history",
	"localStorage",
	"sessionStorage",
	"Storage",
	"StorageEvent",
	"Event",
	"CustomEvent",
	"MouseEvent",
	"KeyboardEvent",
	"FocusEvent",
	"HTMLElement",
	"HTMLInputElement",
	"HTMLButtonElement",
	"HTMLTextAreaElement",
	"HTMLSelectElement",
	"Element",
	"Node",
	"Text",
	"DocumentFragment",
	"MutationObserver",
	"ResizeObserver",
	"getComputedStyle",
	"requestAnimationFrame",
	"cancelAnimationFrame",
	"matchMedia",
	"IS_REACT_ACT_ENVIRONMENT",
] as const) {
	if (key === "IS_REACT_ACT_ENVIRONMENT") {
		(globalThis as Record<string, unknown>)[key] = true;
		continue;
	}
	if (key in win) {
		try {
			Object.defineProperty(globalThis, key, {
				configurable: true,
				writable: true,
				value: (win as unknown as Record<string, unknown>)[key],
			});
		} catch {
			// Ignore non-configurable runtime globals
		}
	}
}

Object.defineProperty(globalThis, "addEventListener", {
	configurable: true,
	writable: true,
	value: win.addEventListener.bind(win),
});
Object.defineProperty(globalThis, "removeEventListener", {
	configurable: true,
	writable: true,
	value: win.removeEventListener.bind(win),
});
Object.defineProperty(globalThis, "dispatchEvent", {
	configurable: true,
	writable: true,
	value: win.dispatchEvent.bind(win),
});

Object.defineProperty(globalThis, "window", {
	configurable: true,
	writable: true,
	value: globalThis,
});

if (!("self" in globalThis)) {
	Object.defineProperty(globalThis, "self", {
		configurable: true,
		writable: true,
		value: globalThis,
	});
}
