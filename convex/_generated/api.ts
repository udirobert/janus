/**
 * Minimal locally-maintained stand-in for `npx convex codegen` output.
 * `api`/`internal`/`components` resolve function references by path string,
 * so untyped anyApi is behaviorally identical to the generated typed API.
 */
import { anyApi, componentsGeneric } from "convex/server";

export const api = anyApi as any;
export const internal = anyApi as any;
export const components = componentsGeneric() as any;
