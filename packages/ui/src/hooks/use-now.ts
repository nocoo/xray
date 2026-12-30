import { useSyncExternalStore } from "react";

type Listener = () => void;

const listeners = new Set<Listener>();
const INTERVAL_MS = 30_000;
let nowMs = Date.now();
let intervalId: number | null = null;

function emit() {
	nowMs = Date.now();
	for (const l of listeners) l();
}

function start() {
	if (intervalId != null || typeof window === "undefined") return;
	// Refresh immediately so a remount after idle does not show a frozen clock.
	nowMs = Date.now();
	intervalId = window.setInterval(emit, INTERVAL_MS);
}

function stop() {
	if (intervalId == null || typeof window === "undefined") return;
	window.clearInterval(intervalId);
	intervalId = null;
}

function subscribe(listener: Listener): () => void {
	listeners.add(listener);
	if (listeners.size === 1) start();
	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) stop();
	};
}

function getSnapshot(): number {
	return nowMs;
}

/**
 * Shared wall-clock tick (one interval for the whole page).
 * Relative timestamps (post time → now) stay fresh without N timers per card.
 */
export function useNow(): number {
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Test helper — advance the shared clock without waiting on the interval. */
export function __tickNowForTests(ms = Date.now()): void {
	nowMs = ms;
	for (const l of listeners) l();
}
