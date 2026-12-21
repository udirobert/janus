/**
 * Minimal locally-maintained stand-in for `npx convex codegen` output.
 * Derived from the real schema, so document types stay accurate.
 */
import type { DataModelFromSchemaDefinition } from "convex/server";
import type schema from "../schema.js";

export type DataModel = DataModelFromSchemaDefinition<typeof schema>;
export type Doc<TableName extends keyof DataModel & string> = any;
