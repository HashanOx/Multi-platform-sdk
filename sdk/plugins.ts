import { CommandLoader } from "./commands/loader.js";
import type { CommandLoaderOptions } from "./commands/loader.js";

export interface PluginLoaderOptions extends Omit<CommandLoaderOptions, "defaultCategory"> {
  /** Category assigned to plugins that do not declare one (default `"plugins"`). */
  defaultCategory?: string;
}

/**
 * Drop-in plugin loader: one file in your `plugins/` directory becomes a
 * command. Reuses the hardened `CommandLoader` (atomic registration, safe hot
 * reload, v1 plugin compatibility) and groups plugins under `plugins` unless
 * they declare their own category/tags.
 */
export class PluginLoader extends CommandLoader {
  constructor(opts: PluginLoaderOptions = {}) {
    super({ defaultCategory: "plugins", ...opts });
  }
}

export function createPluginLoader(opts: PluginLoaderOptions = {}): PluginLoader {
  return new PluginLoader(opts);
}
