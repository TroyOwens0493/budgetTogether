import { createContext, useContext } from "react";

/** Shows a message in the page notice above the current view. */
export const NoticeContext = createContext<(text: string) => void>(() => {});

export function useNotice() {
	return useContext(NoticeContext);
}
