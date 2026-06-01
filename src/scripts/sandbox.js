"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const EVENT_NAMES = new Set([
  "manifest",
  "playerJoin",
  "command",
  "player_message",
  "server_message",
  "player_packet",
  "server_packet",
  "leave"
]);

class ScriptManager {
  constructor({ scriptsDir, logger }) {
    this.scriptsDir = scriptsDir;
    this.logger = logger;
    this.hooks = new Map();
    this.manifests = [];

    for (const eventName of EVENT_NAMES) {
      this.hooks.set(eventName, []);
    }
  }

  loadAll() {
    if (!fs.existsSync(this.scriptsDir)) {
      return;
    }

    const files = fs.readdirSync(this.scriptsDir)
      .filter((entry) => entry.toLowerCase().endsWith(".js"))
      .sort();

    for (const file of files) {
      this.loadFile(path.join(this.scriptsDir, file));
    }
  }

  loadFile(filePath) {
    const code = fs.readFileSync(filePath, "utf8");
    const fileName = path.basename(filePath);
    const context = vm.createContext({
      console: {
        log: (...parts) => this.logger.log(`[script:${fileName}]`, ...parts),
        warn: (...parts) => this.logger.log(`[script:${fileName}:warn]`, ...parts),
        error: (...parts) => this.logger.log(`[script:${fileName}:error]`, ...parts)
      },
      manifest: (metadata) => {
        const clean = sanitizeForScript(metadata);
        this.manifests.push({ file: fileName, ...clean });
        this.hooks.get("manifest").push({ fileName, context, fn: () => clean });
      },
      on: (eventName, fn) => {
        if (!EVENT_NAMES.has(eventName)) {
          throw new Error(`Unknown script event: ${eventName}`);
        }
        if (typeof fn !== "function") {
          throw new Error(`Hook for ${eventName} must be a function`);
        }
        this.hooks.get(eventName).push({ fileName, context, fn });
      },
      cancel: (reason = "cancelled") => ({ cancel: true, reason: String(reason) })
    }, {
      name: `script:${fileName}`
    });

    context.globalThis = context;
    const script = new vm.Script(code, { filename: filePath });
    script.runInContext(context, { timeout: 1000 });
    this.logger.debug(`Loaded script ${fileName}`);
  }

  emit(eventName, event) {
    const results = [];
    const hooks = this.hooks.get(eventName) || [];

    for (const hook of hooks) {
      try {
        const result = runHook(hook, sanitizeForScript(event));
        results.push({ fileName: hook.fileName, result });
      } catch (error) {
        this.logger.log(`Script hook failed: ${hook.fileName}:${eventName}`, error);
      }
    }

    return results;
  }

  emitCancelable(eventName, event) {
    const results = this.emit(eventName, event);
    const reasons = [];

    for (const item of results) {
      if (item.result === false) {
        reasons.push(`${item.fileName}: returned false`);
      } else if (item.result && item.result.cancel) {
        reasons.push(`${item.fileName}: ${item.result.reason || "cancelled"}`);
      } else if (item.result && item.result.cancelled) {
        reasons.push(`${item.fileName}: ${item.result.reason || "cancelled"}`);
      }
    }

    return {
      cancelled: reasons.length > 0,
      reasons,
      results
    };
  }
}

function runHook(hook, event) {
  hook.context.__currentHook = hook.fn;
  hook.context.__currentEventJson = JSON.stringify(event);
  try {
    return vm.runInContext(`
      (() => {
        const event = JSON.parse(__currentEventJson);
        let cancelled = false;
        let reason = "";
        event.cancel = (value = "cancelled") => {
          cancelled = true;
          reason = String(value);
        };
        const value = __currentHook(Object.freeze(event));
        if (cancelled) {
          return { cancelled: true, reason };
        }
        return value;
      })()
    `, hook.context, { timeout: 250 });
  } finally {
    delete hook.context.__currentHook;
    delete hook.context.__currentEventJson;
  }
}

function sanitizeForScript(value) {
  const text = JSON.stringify(value, (_key, current) => {
    if (Buffer.isBuffer(current)) {
      return current.toString("hex");
    }
    if (typeof current === "bigint") {
      return current.toString();
    }
    if (typeof current === "function") {
      return undefined;
    }
    return current;
  });

  return text === undefined ? undefined : JSON.parse(text);
}

module.exports = { ScriptManager, EVENT_NAMES };
