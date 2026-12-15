// The claims ledger, stored images and the audit trail, behind a small
// interface. The JSON-file implementation is for local development and
// demos: serverless file systems are ephemeral, so production should swap in
// a database-backed Store with the same methods.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pastClaimsJson from "./data/past-claims.json" with { type: "json" };
import type { AuditEntry, Claim, StoredReceipt } from "./types";

export interface Store {
  getClaim(id: string): Claim | undefined;
  listClaims(filter?: { employeeId?: string; status?: Claim["status"][]; period?: string }): Claim[];
  saveClaim(claim: Claim): void;
  nextId(prefix: "CLM" | "L" | "T" | "D"): string;
  putImage(imageId: string, bytes: Uint8Array, mediaType: string): void;
  getImage(imageId: string): { bytes: Uint8Array; mediaType: string } | undefined;
  /** A receipt's fingerprints and reading, saved by read_receipt before it joins a claim line. */
  saveReceipt(receipt: StoredReceipt): void;
  getReceipt(imageId: string): StoredReceipt | undefined;
  appendAudit(entry: Omit<AuditEntry, "seq" | "at"> & { at?: string }): AuditEntry;
  listAudit(filter?: { claimId?: string }): AuditEntry[];
  /** Returns true the first time a key is seen, false after (used to drop repeated deliveries). */
  markDelivery(key: string): boolean;
}

interface FileState {
  claims: Claim[];
  counters: Record<string, number>;
  deliveries: string[];
  receipts: Record<string, StoredReceipt>;
}

export class JsonFileStore implements Store {
  private readonly statePath: string;
  private readonly auditPath: string;
  private readonly imageDir: string;

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
    this.statePath = join(dir, "state.json");
    this.auditPath = join(dir, "audit.jsonl");
    this.imageDir = join(dir, "images");
    mkdirSync(this.imageDir, { recursive: true });
    if (!existsSync(this.statePath)) {
      this.write({
        claims: structuredClone(pastClaimsJson.claims as unknown as Claim[]),
        counters: { CLM: 2000, L: 1, T: 1, D: 1 },
        deliveries: [],
        receipts: {},
      });
    }
  }

  private read(): FileState {
    return JSON.parse(readFileSync(this.statePath, "utf8")) as FileState;
  }

  private write(state: FileState): void {
    const tmp = `${this.statePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, this.statePath);
  }

  getClaim(id: string): Claim | undefined {
    return this.read().claims.find((c) => c.id === id);
  }

  listClaims(filter: { employeeId?: string; status?: Claim["status"][]; period?: string } = {}): Claim[] {
    return this.read().claims.filter(
      (c) =>
        (filter.employeeId === undefined || c.employeeId === filter.employeeId) &&
        (filter.status === undefined || filter.status.includes(c.status)) &&
        (filter.period === undefined || c.period === filter.period),
    );
  }

  saveClaim(claim: Claim): void {
    const state = this.read();
    const i = state.claims.findIndex((c) => c.id === claim.id);
    if (i >= 0) state.claims[i] = claim;
    else state.claims.push(claim);
    this.write(state);
  }

  nextId(prefix: "CLM" | "L" | "T" | "D"): string {
    const state = this.read();
    const n = (state.counters[prefix] ?? 1) + 1;
    state.counters[prefix] = n;
    this.write(state);
    return `${prefix}-${n}`;
  }

  putImage(imageId: string, bytes: Uint8Array, mediaType: string): void {
    if (!/^[A-Za-z0-9_-]+$/.test(imageId)) throw new Error("bad image id");
    writeFileSync(join(this.imageDir, imageId), bytes);
    writeFileSync(join(this.imageDir, `${imageId}.type`), mediaType);
  }

  getImage(imageId: string): { bytes: Uint8Array; mediaType: string } | undefined {
    if (!/^[A-Za-z0-9_-]+$/.test(imageId)) return undefined;
    const p = join(this.imageDir, imageId);
    if (!existsSync(p)) return undefined;
    return { bytes: new Uint8Array(readFileSync(p)), mediaType: readFileSync(`${p}.type`, "utf8") };
  }

  saveReceipt(receipt: StoredReceipt): void {
    const state = this.read();
    state.receipts = { ...(state.receipts ?? {}), [receipt.imageId]: receipt };
    this.write(state);
  }

  getReceipt(imageId: string): StoredReceipt | undefined {
    return this.read().receipts?.[imageId];
  }

  appendAudit(entry: Omit<AuditEntry, "seq" | "at"> & { at?: string }): AuditEntry {
    const seq = this.listAudit().length + 1;
    const full: AuditEntry = { ...entry, seq, at: entry.at ?? new Date().toISOString() };
    appendFileSync(this.auditPath, `${JSON.stringify(full)}\n`);
    return full;
  }

  listAudit(filter: { claimId?: string } = {}): AuditEntry[] {
    if (!existsSync(this.auditPath)) return [];
    return readFileSync(this.auditPath, "utf8")
      .split("\n")
      .filter((l) => l.trim() !== "")
      .map((l) => JSON.parse(l) as AuditEntry)
      .filter((e) => filter.claimId === undefined || e.claimId === filter.claimId);
  }

  markDelivery(key: string): boolean {
    const state = this.read();
    if (state.deliveries.includes(key)) return false;
    state.deliveries.push(key);
    // Keep the most recent 5,000 keys.
    if (state.deliveries.length > 5000) state.deliveries.splice(0, state.deliveries.length - 5000);
    this.write(state);
    return true;
  }
}

let current: Store | undefined;

export function getStore(): Store {
  if (!current) current = new JsonFileStore(process.env.HISAAB_DATA_DIR || join(process.cwd(), ".data"));
  return current;
}

/** Tests and evals point the store somewhere else. */
export function useStore(store: Store): void {
  current = store;
}
