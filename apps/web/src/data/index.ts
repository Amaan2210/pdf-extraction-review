import { api } from "./api";
import { sample } from "./sample";
import type { DataSource } from "./source";

/** The one switch. `pnpm dev:sample` runs Vite in "sample" mode; every other run uses the real API. */
export const usingSample = import.meta.env.MODE === "sample";

export const data: DataSource = usingSample ? sample : api;

export { OutOfDateError } from "./source";
