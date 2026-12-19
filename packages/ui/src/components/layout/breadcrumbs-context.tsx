import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";

export interface BreadcrumbItem {
	label: string;
	href?: string;
}

interface BreadcrumbsContextValue {
	breadcrumbs: BreadcrumbItem[];
	setBreadcrumbs: (items: BreadcrumbItem[]) => void;
}

const BreadcrumbsContext = createContext<BreadcrumbsContextValue | null>(null);

export function BreadcrumbsProvider({ children }: { children: ReactNode }) {
	const [breadcrumbs, setBreadcrumbsState] = useState<BreadcrumbItem[]>([]);
	const setBreadcrumbs = useCallback((items: BreadcrumbItem[]) => {
		setBreadcrumbsState(items);
	}, []);
	const value = useMemo(() => ({ breadcrumbs, setBreadcrumbs }), [breadcrumbs, setBreadcrumbs]);
	return <BreadcrumbsContext.Provider value={value}>{children}</BreadcrumbsContext.Provider>;
}

export function useBreadcrumbs() {
	const ctx = useContext(BreadcrumbsContext);
	if (!ctx) {
		throw new Error("useBreadcrumbs must be used within BreadcrumbsProvider");
	}
	return ctx;
}

export function usePageBreadcrumbs(items: BreadcrumbItem[]) {
	const { setBreadcrumbs } = useBreadcrumbs();
	const key = items.map((item) => `${item.label}\0${item.href ?? ""}`).join("\n");
	useEffect(() => {
		setBreadcrumbs(items);
		return () => setBreadcrumbs([]);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- key serializes items structurally
	}, [setBreadcrumbs, key]);
}
