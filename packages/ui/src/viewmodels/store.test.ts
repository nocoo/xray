import { describe, expect, test, vi } from "bun:test";

import {
	createFormVm,
	createResourceVm,
	createSequencer,
	createStore,
	errMsg,
	runMutation,
	runSequenced,
} from "./store";

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe("store primitives", () => {
	test("setState merges and notifies", () => {
		const store = createStore({ a: 1, b: "x" });
		const spy = vi.fn();
		const unsub = store.subscribe(spy);
		store.setState({ a: 2 });
		expect(store.getState()).toEqual({ a: 2, b: "x" });
		expect(spy).toHaveBeenCalledOnce();
		store.setState((s) => ({ b: `${s.b}y` }));
		expect(store.getState().b).toBe("xy");
		unsub();
		store.setState({ a: 3 });
		expect(spy).toHaveBeenCalledTimes(2);
	});

	test("errMsg", () => {
		expect(errMsg(new Error("e"))).toBe("e");
		expect(errMsg("s")).toBe("s");
	});

	test("runSequenced ignores stale success, stale error, and skips stale onFinally", async () => {
		const seq = createSequencer();
		const first = deferred<string>();
		const second = deferred<string>();
		const onSuccess = vi.fn();
		const onError = vi.fn();
		const onFinally = vi.fn();

		const p1 = runSequenced(seq, () => first.promise, onSuccess, onError, onFinally);
		const p2 = runSequenced(seq, () => second.promise, onSuccess, onError, onFinally);
		first.resolve("old");
		expect(await p1).toBe(false);
		expect(onSuccess).not.toHaveBeenCalled();
		expect(onFinally).not.toHaveBeenCalled();

		second.resolve("fresh");
		expect(await p2).toBe(true);
		expect(onSuccess).toHaveBeenCalledExactlyOnceWith("fresh");
		expect(onFinally).toHaveBeenCalledOnce();

		const failing = deferred<string>();
		const p3 = runSequenced(seq, () => failing.promise, onSuccess, onError);
		seq.invalidate();
		failing.reject(new Error("stale err"));
		expect(await p3).toBe(false);
		expect(onError).not.toHaveBeenCalled();

		const p4 = runSequenced(seq, () => Promise.reject("boom"), onSuccess, onError);
		expect(await p4).toBe(false);
		expect(onError).toHaveBeenCalledExactlyOnceWith("boom");
	});

	test("runMutation guards busy state, sets onBefore, and resets busy on error", async () => {
		const store = createStore({ busy: false, error: "old" as string | null, saved: true });
		const pending = deferred<number>();
		const p1 = runMutation(
			store,
			() => pending.promise,
			() => ({ saved: false }),
		);
		expect(store.getState()).toEqual({ busy: true, error: null, saved: false });
		expect(await runMutation(store, async () => 99)).toBeUndefined();
		pending.resolve(42);
		expect(await p1).toBe(42);
		expect(store.getState().busy).toBe(false);

		const fail = await runMutation(store, async () => {
			throw new Error("failed");
		});
		expect(fail).toBeUndefined();
		expect(store.getState()).toMatchObject({ busy: false, error: "failed" });
	});

	test("createResourceVm loads data and handles errors", async () => {
		const fetcher = vi.fn().mockResolvedValueOnce([1, 2]).mockRejectedValueOnce(new Error("down"));
		const vm = createResourceVm(fetcher, [] as number[]);
		expect(await vm.load()).toBe(true);
		expect(vm.getState()).toEqual({ data: [1, 2], loading: false, error: null });
		expect(await vm.load()).toBe(false);
		expect(vm.getState()).toEqual({ data: [1, 2], loading: false, error: "down" });
	});

	test("createFormVm tracks baseline dirty state and clears saved on patch", () => {
		const form = createFormVm({ name: "a", secret: "" }, (s) => `${s.name}:${s.secret}`);
		expect(form.getBaseline()).toBe("a:");
		expect(form.isDirty()).toBe(false);
		form.setState({ saved: true });
		form.patch({ name: "b" });
		expect(form.getState().saved).toBe(false);
		expect(form.isDirty()).toBe(true);
		form.setBaseline({ name: "b", secret: "" });
		expect(form.isDirty()).toBe(false);
	});
});
