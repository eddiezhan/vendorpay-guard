import fs from "node:fs/promises";
import path from "node:path";

export class RecordStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.records = [];
  }

  async load() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const text = await fs.readFile(this.filePath, "utf8");
      this.records = text
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      this.records = [];
    }
    return this.records;
  }

  list() {
    return [...this.records].reverse();
  }

  async add(record) {
    this.records.push(record);
    await fs.appendFile(this.filePath, `${JSON.stringify(record)}\n`, {
      mode: 0o600,
    });
    return record;
  }
}
