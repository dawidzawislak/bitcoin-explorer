import { and, eq, isNotNull, or } from "drizzle-orm";
import { entityIdForName } from "@/domain/entities";
import type { AddressLabel, EntityCategory } from "@/domain/models";
import type { Database } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { labelKey, type Verification } from "./overlay";

export interface NewUserLabel {
  name: string;
  category: EntityCategory;
  note: string | null;
  /** If set, the label is created already verified by this investigator. */
  verifiedBy: string | null;
}

export interface VerificationInput {
  source: string;
  name: string;
  category: EntityCategory;
  confidence: number;
  verified: boolean;
  by: string;
  note: string | null;
}

/** Investigator-owned label data: user labels and verifications. */
export interface LabelStore {
  readonly persistent: boolean;
  userLabels(address: string): Promise<AddressLabel[]>;
  addUserLabel(address: string, input: NewUserLabel): Promise<AddressLabel>;
  removeUserLabel(address: string, name: string): Promise<boolean>;
  verifications(address: string): Promise<Verification[]>;
  setVerification(address: string, input: VerificationInput): Promise<Verification>;
}

/** User label confidence: an investigator assertion, still unverified until marked so. */
export const USER_LABEL_CONFIDENCE = 0.9;

const nowS = () => Math.floor(Date.now() / 1000);

function userLabel(address: string, r: { name: string; category: EntityCategory; note: string | null; verifiedAt: number | null; verifiedBy: string | null; createdAt: number }): AddressLabel {
  return {
    name: r.name,
    category: r.category,
    source: "user",
    confidence: USER_LABEL_CONFIDENCE,
    verifiedAt: r.verifiedAt,
    verifiedBy: r.verifiedBy,
    note: r.note,
    entityId: entityIdForName(r.name),
    provenance: { provider: "local", kind: "user", fetchedAt: r.createdAt, cached: false, resource: `user-label:${address}` },
  };
}

/** Process-local store (used when DATABASE_URL is not configured). Data is lost on restart. */
export class MemoryLabelStore implements LabelStore {
  readonly persistent = false;
  private readonly users = new Map<string, Map<string, AddressLabel>>();
  private readonly verifs = new Map<string, Map<string, Verification>>();

  async userLabels(address: string) {
    return [...(this.users.get(address)?.values() ?? [])];
  }

  async addUserLabel(address: string, input: NewUserLabel) {
    const now = nowS();
    const label = userLabel(address, { ...input, verifiedAt: input.verifiedBy ? now : null, createdAt: now });
    const m = this.users.get(address) ?? new Map();
    m.set(label.name.toLowerCase(), label);
    this.users.set(address, m);
    return label;
  }

  async removeUserLabel(address: string, name: string) {
    this.verifs.get(address)?.delete(labelKey("user", name));
    return this.users.get(address)?.delete(name.toLowerCase()) ?? false;
  }

  async verifications(address: string) {
    return [...(this.verifs.get(address)?.values() ?? [])];
  }

  async setVerification(address: string, input: VerificationInput) {
    const v: Verification = {
      source: input.source,
      name: input.name,
      verifiedAt: input.verified ? nowS() : null,
      verifiedBy: input.verified ? input.by : null,
      note: input.note,
    };
    const m = this.verifs.get(address) ?? new Map();
    m.set(labelKey(input.source, input.name), v);
    this.verifs.set(address, m);
    // Keep a user label's own fields in sync.
    const ul = this.users.get(address)?.get(input.name.toLowerCase());
    if (input.source === "user" && ul) Object.assign(ul, { verifiedAt: v.verifiedAt, verifiedBy: v.verifiedBy, note: v.note ?? ul.note });
    return v;
  }
}

/** PostgreSQL-backed store using the `address_labels` and `entities` tables. */
export class PgLabelStore implements LabelStore {
  readonly persistent = true;
  constructor(private readonly db: Database) {}

  private async ensureEntity(name: string, category: EntityCategory) {
    const id = entityIdForName(name);
    await this.db.insert(s.entities).values({ id, name, category }).onConflictDoNothing();
    return id;
  }

  async userLabels(address: string) {
    const rows = await this.db
      .select()
      .from(s.addressLabels)
      .where(and(eq(s.addressLabels.address, address), eq(s.addressLabels.source, "user")));
    return rows.map((r) =>
      userLabel(address, {
        name: r.name,
        category: r.category,
        note: r.note,
        verifiedAt: r.verifiedAt ? Math.floor(r.verifiedAt.getTime() / 1000) : null,
        verifiedBy: r.verifiedBy,
        createdAt: Math.floor(r.fetchedAt.getTime() / 1000),
      }),
    );
  }

  async addUserLabel(address: string, input: NewUserLabel) {
    const entityId = await this.ensureEntity(input.name, input.category);
    const now = new Date();
    const row = {
      address,
      name: input.name,
      category: input.category,
      source: "user",
      confidence: USER_LABEL_CONFIDENCE,
      verifiedAt: input.verifiedBy ? now : null,
      verifiedBy: input.verifiedBy,
      note: input.note,
      entityId,
      fetchedAt: now,
    };
    await this.db
      .insert(s.addressLabels)
      .values(row)
      .onConflictDoUpdate({ target: [s.addressLabels.address, s.addressLabels.source, s.addressLabels.name], set: row });
    return userLabel(address, { ...input, verifiedAt: row.verifiedAt ? Math.floor(now.getTime() / 1000) : null, createdAt: Math.floor(now.getTime() / 1000) });
  }

  async removeUserLabel(address: string, name: string) {
    const r = await this.db
      .delete(s.addressLabels)
      .where(and(eq(s.addressLabels.address, address), eq(s.addressLabels.source, "user"), eq(s.addressLabels.name, name)))
      .returning({ id: s.addressLabels.id });
    return r.length > 0;
  }

  async verifications(address: string) {
    const rows = await this.db
      .select()
      .from(s.addressLabels)
      .where(and(eq(s.addressLabels.address, address), or(isNotNull(s.addressLabels.verifiedAt), isNotNull(s.addressLabels.note))));
    return rows.map((r) => ({
      source: r.source,
      name: r.name,
      verifiedAt: r.verifiedAt ? Math.floor(r.verifiedAt.getTime() / 1000) : null,
      verifiedBy: r.verifiedBy,
      note: r.note,
    }));
  }

  async setVerification(address: string, input: VerificationInput) {
    const entityId = await this.ensureEntity(input.name, input.category);
    const now = new Date();
    const fields = {
      verifiedAt: input.verified ? now : null,
      verifiedBy: input.verified ? input.by : null,
      note: input.note,
      entityId,
    };
    await this.db
      .insert(s.addressLabels)
      .values({ address, name: input.name, category: input.category, source: input.source, confidence: input.confidence, fetchedAt: now, ...fields })
      .onConflictDoUpdate({ target: [s.addressLabels.address, s.addressLabels.source, s.addressLabels.name], set: fields });
    return {
      source: input.source,
      name: input.name,
      verifiedAt: input.verified ? Math.floor(now.getTime() / 1000) : null,
      verifiedBy: fields.verifiedBy,
      note: input.note,
    };
  }
}
