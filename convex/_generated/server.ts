/**
 * Minimal locally-maintained stand-in for `npx convex codegen` output.
 * Regenerate with `npx convex codegen` once a deployment is configured;
 * these exports are exactly what codegen emits (untyped api + generic
 * function builders), so the generated files are drop-in replacements.
 */
export {
  queryGeneric as query,
  mutationGeneric as mutation,
  internalQueryGeneric as internalQuery,
  internalMutationGeneric as internalMutation,
  actionGeneric as action,
  internalActionGeneric as internalAction,
  httpActionGeneric as httpAction,
} from "convex/server";
