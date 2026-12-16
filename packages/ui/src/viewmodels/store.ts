export type Listener = () => void;

export type Store<T> = {
	getState: () => T;
	setState: (partial: Partial<T> | ((s: T) => Partial<T>)) => void;
	subscribe: (listener: Listener) => () => void;
};

export function createStore<T extends object>(initial: T): Store<T> {
	let state = initial;
	const listeners = new Set<Listener>();
	return {
		getState: () => state,
		setState: (partial) => {
			const next = typeof partial === "function" ? partial(state) : partial;
			state = { ...state, ...next };
			for (const l of listeners) l();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

export function errMsg(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

export function createSequencer() {
	let seq = 0;
	return {
		next: () => ++seq,
		current: () => seq,
		invalidate: () => {
			++seq;
		},
	};
}

export async function runSequenced<T>(
	seq: ReturnType<typeof createSequencer>,
	task: () => Promise<T>,
	onSuccess: (value: T) => void,
	onError: (message: string) => void,
	onFinally?: () => void,
): Promise<boolean> {
	const id = seq.next();
	try {
		const value = await task();
		if (seq.current() !== id) return false;
		onSuccess(value);
		return true;
	} catch (e) {
		if (seq.current() !== id) return false;
		onError(errMsg(e));
		return false;
	} finally {
		if (seq.current() === id) onFinally?.();
	}
}

export async function runMutation<S extends { busy: boolean; error: string | null }, T>(
	store: Store<S>,
	task: () => Promise<T>,
	onBefore?: () => Partial<S>,
): Promise<T | undefined> {
	if (store.getState().busy) return undefined;
	store.setState({ busy: true, error: null, ...onBefore?.() } as Partial<S>);
	try {
		return await task();
	} catch (e) {
		store.setState({ error: errMsg(e) } as Partial<S>);
		return undefined;
	} finally {
		store.setState({ busy: false } as Partial<S>);
	}
}

export function createResourceVm<T>(fetcher: () => Promise<T>, initialData: T) {
	const store = createStore({
		data: initialData,
		loading: false,
		error: null as string | null,
	});
	const seq = createSequencer();
	return {
		...store,
		async load() {
			store.setState({ loading: true, error: null });
			return runSequenced(
				seq,
				fetcher,
				(data) => store.setState({ data, loading: false }),
				(error) => store.setState({ error, loading: false }),
			);
		},
	};
}

export function createFormVm<S extends object>(initial: S, formKey: (s: S) => string) {
	const store = createStore({
		...initial,
		loading: false,
		saving: false,
		error: null as string | null,
		saved: false,
	});
	let baseline = formKey(initial);
	return {
		...store,
		getBaseline: () => baseline,
		setBaseline: (next: S) => {
			baseline = formKey(next);
		},
		isDirty: () => formKey(store.getState()) !== baseline,
		patch(partial: Partial<S>) {
			store.setState({ ...partial, saved: false } as Partial<
				typeof store extends Store<infer U> ? U : never
			>);
		},
	};
}
