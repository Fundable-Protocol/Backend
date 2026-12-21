import { loadConfig } from "./schema.js";
import type { Config } from "./schema.js";
export { loadConfig, type Config } from "./schema.js";

let config: Config;
try {
  config = loadConfig(process.env);
} catch (error) {
  process.stderr.write(`Invalid environment variables: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
  throw error;
}
export { config };
export default config;
