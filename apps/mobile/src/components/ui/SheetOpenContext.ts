import { createContext } from "react";

/** False once a sheet starts closing; its content stays mounted until the dismiss animation ends. */
export const SheetOpenContext = createContext(true);

/**
 * Closes the sheet, then runs `then`. Opening a page or sheet before the close ends would race the
 * dismissal.
 */
export const SheetCloseContext = createContext<(then?: () => void) => void>((then) => then?.());
