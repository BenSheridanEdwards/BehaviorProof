import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CONFIG_PATH, DEFAULT_CONFIG, LOCAL_CONFIG_PATH, readConfig, parseLocalConfig, } from "./artifact.js";
function committedConfig(cwd) {
    const file = path.join(cwd, CONFIG_PATH);
    if (!existsSync(file))
        return { config: DEFAULT_CONFIG };
    const { config, refused } = readConfig(readFileSync(file, "utf8"));
    return {
        config,
        ...(refused?.file === "config"
            ? { configUnread: refused.reason.replace(/\s+/g, " ").slice(0, 200) }
            : {}),
    };
}
function localConfig(cwd) {
    const file = path.join(cwd, LOCAL_CONFIG_PATH);
    try {
        return existsSync(file)
            ? parseLocalConfig(JSON.parse(readFileSync(file, "utf8")))
            : {};
    }
    catch (error) {
        throw new Error(`Invalid BehaviorProof local config in ${LOCAL_CONFIG_PATH}: ${error instanceof Error ? error.message : String(error)}`);
    }
}
const ON = new Set(["1", "true", "yes", "on"]);
const OFF = new Set(["0", "false", "no", "off"]);
// Unset means "use the committed config". A value we cannot read is an
// error, so a typo never silently turns the assessment off.
function enabledFromEnv(value) {
    const flag = value?.trim().toLowerCase();
    if (!flag)
        return undefined;
    if (ON.has(flag))
        return true;
    if (OFF.has(flag))
        return false;
    throw new Error(`Invalid BEHAVIORPROOF_ASSESSMENT value "${value}". Use 1 or 0.`);
}
/**
 * Resolve how the behaviour assessment runs for this invocation.
 *
 * Precedence, first set value wins:
 * - Mode: `agent` option, `BEHAVIORPROOF_ASSESSMENT`, committed
 *   `assessment.enabled`, off.
 * - Model: `BEHAVIORPROOF_MODEL`, committed `assessment.model`, the
 *   reviewer default.
 * - API key: the provider environment key, then its key in gitignored
 *   `.behaviorproof/local.json`. The committed config cannot hold a key.
 */
export function resolveAssessmentRuntime(options) {
    const env = options.env ?? process.env;
    const { config, configUnread } = committedConfig(options.cwd);
    const { assessment } = config;
    const enabled = enabledFromEnv(env.BEHAVIORPROOF_ASSESSMENT) ?? assessment.enabled;
    const model = env.BEHAVIORPROOF_MODEL?.trim() || assessment.model;
    const provider = assessmentProvider(env.BEHAVIORPROOF_PROVIDER?.trim() || assessment.provider);
    const apiKey = assessmentKey(provider, env, options.cwd);
    return {
        provider,
        agent: options.agent ?? (enabled ? "required" : "none"),
        ...(model ? { model } : {}),
        ...(apiKey ? { apiKey } : {}),
        ...(configUnread ? { configUnread } : {}),
    };
}
function assessmentProvider(value = "openai") {
    if (value !== "openai" && value !== "anthropic")
        throw new Error("Invalid BEHAVIORPROOF_PROVIDER. Use openai or anthropic.");
    return value;
}
// The report action passes OPENAI_API_KEY as an empty string when unset.
// Empty values fall through to the local file for either provider.
function assessmentKey(provider, env, cwd) {
    return provider === "anthropic"
        ? env.ANTHROPIC_API_KEY?.trim() || localConfig(cwd).anthropicApiKey
        : env.OPENAI_API_KEY?.trim() || localConfig(cwd).openaiApiKey;
}
