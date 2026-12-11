import { sql } from "void/db";
import { sqliteTable, text } from "void/schema-d1";

/** 共有用に保存したパッチ。patch は保存前に sanitizePatch を通した JSON */
export const patches = sqliteTable("patches", {
  id: text("id").primaryKey(),
  patch: text("patch").notNull(),
  /** そのパッチに至るまでの指示（古い順） */
  prompts: text("prompts").notNull(),
  createdAt: text("created_at").notNull().default(sql`(datetime('now'))`),
});
