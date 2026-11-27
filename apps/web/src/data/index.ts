import { api } from "./api";
import type { DataSource } from "./source";

/** The one switch. `pnpm dev:sample` runs Vite in "sample" mode; every other run uses the real API. */
export const usingSample = import.meta.env.MODE === "sample";

// The sample data is loaded only in sample mode, so the real build does not contain it.
export const data: DataSource = usingSample ? (await import("./sample")).sample : api;

export { OutOfDateError } from "./source";
