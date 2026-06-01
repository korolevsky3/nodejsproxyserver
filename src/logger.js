"use strict";

const fs = require("node:fs");
const path = require("node:path");

class AppLogger {
  constructor() {
    this.stream = null;
    this.filePath = null;
    this.verbose = false;
  }

  setVerbose(value) {
    this.verbose = Boolean(value);
  }

  log(...parts) {
    const line = `[${new Date().toISOString()}] ${parts.map(formatPart).join(" ")}`;
    console.log(line);
    if (this.stream) {
      this.stream.write(`${line}\n`);
    }
  }

  info(...parts) {
    this.writeLine(`[INFO] ${parts.map(formatPart).join(" ")}`);
  }

  warn(...parts) {
    this.writeLine(`[WARN] ${parts.map(formatPart).join(" ")}`);
  }

  plain(...parts) {
    this.writeLine(parts.map(formatPart).join(" "));
  }

  debug(...parts) {
    if (this.verbose) {
      this.log(...parts);
    }
  }

  setFile(filePath) {
    this.closeFile();
    const resolved = path.resolve(process.cwd(), filePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.stream = fs.createWriteStream(resolved, { flags: "a" });
    this.filePath = resolved;
    this.log(`Log file enabled: ${resolved}`);
  }

  closeFile() {
    if (this.stream) {
      this.stream.end();
      this.stream = null;
      this.filePath = null;
    }
  }

  writeLine(line) {
    console.log(line);
    if (this.stream) {
      this.stream.write(`${line}\n`);
    }
  }
}

function formatPart(part) {
  if (typeof part === "string") {
    return part;
  }
  if (part instanceof Error) {
    return part.stack || part.message;
  }
  try {
    return JSON.stringify(part);
  } catch {
    return String(part);
  }
}

module.exports = { AppLogger };
