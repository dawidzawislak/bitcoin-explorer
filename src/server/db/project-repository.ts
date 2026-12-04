import { and, desc, eq, sql } from "drizzle-orm";
import type { InvestigationFileV1 } from "@/features/export/investigation-file";
import type { Database } from "./client";
import * as s from "./schema";

const unix = (d: Date | null) => (d ? Math.floor(d.getTime() / 1000) : null);

export interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  createdAt: number;
  updatedAt: number;
  snapshotCount: number;
  lastSnapshotAt: number | null;
}

export interface SnapshotSummary {
  id: string;
  name: string;
  isAutosave: boolean;
  createdAt: number;
  addressCount: number;
  transactionCount: number;
  viewMode: string;
}

/** Projects and graph snapshots (snapshot = self-contained investigation file). */
export class ProjectRepository {
  constructor(private readonly db: Database) {}

  async list(): Promise<ProjectSummary[]> {
    const rows = await this.db
      .select({
        id: s.projects.id,
        name: s.projects.name,
        description: s.projects.description,
        createdAt: s.projects.createdAt,
        updatedAt: s.projects.updatedAt,
        snapshotCount: sql<number>`count(${s.graphSnapshots.id})::int`,
        lastSnapshotAt: sql<Date | null>`max(${s.graphSnapshots.createdAt})`,
      })
      .from(s.projects)
      .leftJoin(s.graphSnapshots, eq(s.graphSnapshots.projectId, s.projects.id))
      .groupBy(s.projects.id)
      .orderBy(desc(s.projects.updatedAt));
    return rows.map((r) => ({
      ...r,
      createdAt: unix(r.createdAt)!,
      updatedAt: unix(r.updatedAt)!,
      lastSnapshotAt: r.lastSnapshotAt ? unix(new Date(r.lastSnapshotAt)) : null,
    }));
  }

  async create(name: string, description: string | null): Promise<ProjectSummary> {
    const [p] = await this.db.insert(s.projects).values({ name, description }).returning();
    return { id: p.id, name: p.name, description: p.description, createdAt: unix(p.createdAt)!, updatedAt: unix(p.updatedAt)!, snapshotCount: 0, lastSnapshotAt: null };
  }

  async get(id: string): Promise<(ProjectSummary & { snapshots: SnapshotSummary[] }) | null> {
    const [p] = await this.db.select().from(s.projects).where(eq(s.projects.id, id));
    if (!p) return null;
    const snaps = await this.db
      .select({
        id: s.graphSnapshots.id,
        name: s.graphSnapshots.name,
        createdAt: s.graphSnapshots.createdAt,
        addressCount: sql<number>`coalesce(array_length(${s.graphSnapshots.addresses}, 1), 0)::int`,
        transactionCount: sql<number>`coalesce(array_length(${s.graphSnapshots.txids}, 1), 0)::int`,
        viewMode: s.graphSnapshots.viewMode,
        isAutosave: s.graphSnapshots.isAutosave,
      })
      .from(s.graphSnapshots)
      .where(eq(s.graphSnapshots.projectId, id))
      // Autosave first, then manual snapshots newest-first.
      .orderBy(desc(s.graphSnapshots.isAutosave), desc(s.graphSnapshots.createdAt));
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      createdAt: unix(p.createdAt)!,
      updatedAt: unix(p.updatedAt)!,
      snapshotCount: snaps.length,
      lastSnapshotAt: snaps[0] ? unix(snaps[0].createdAt) : null,
      snapshots: snaps.map((x) => ({ ...x, createdAt: unix(x.createdAt)! })),
    };
  }

  async update(id: string, patch: { name?: string; description?: string | null }): Promise<boolean> {
    const r = await this.db
      .update(s.projects)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(s.projects.id, id))
      .returning({ id: s.projects.id });
    return r.length > 0;
  }

  async remove(id: string): Promise<boolean> {
    const r = await this.db.delete(s.projects).where(eq(s.projects.id, id)).returning({ id: s.projects.id });
    return r.length > 0;
  }

  async createSnapshot(projectId: string, name: string, file: InvestigationFileV1): Promise<SnapshotSummary | null> {
    return this.db.transaction(async (trx) => {
      const [p] = await trx.select({ id: s.projects.id }).from(s.projects).where(eq(s.projects.id, projectId));
      if (!p) return null;
      const nodes = Object.entries(file.graph.positions).map(([id, pos]) => ({ addressId: id, positionX: pos.x, positionY: pos.y, visualState: "default" }));
      const [snap] = await trx
        .insert(s.graphSnapshots)
        .values({ projectId, name, viewMode: file.graph.viewMode, addresses: file.graph.addresses, txids: file.graph.txids, nodes, state: file })
        .returning();
      await trx.update(s.projects).set({ updatedAt: new Date() }).where(eq(s.projects.id, projectId));
      return {
        id: snap.id,
        name: snap.name,
        isAutosave: false,
        createdAt: unix(snap.createdAt)!,
        addressCount: file.graph.addresses.length,
        transactionCount: file.graph.txids.length,
        viewMode: snap.viewMode,
      };
    });
  }

  /** Creates or overwrites the project's autosave snapshot. */
  async upsertAutosave(projectId: string, file: InvestigationFileV1): Promise<SnapshotSummary | null> {
    return this.db.transaction(async (trx) => {
      const [p] = await trx.select({ id: s.projects.id }).from(s.projects).where(eq(s.projects.id, projectId));
      if (!p) return null;
      const nodes = Object.entries(file.graph.positions).map(([id, pos]) => ({ addressId: id, positionX: pos.x, positionY: pos.y, visualState: "default" }));
      const values = { viewMode: file.graph.viewMode, addresses: file.graph.addresses, txids: file.graph.txids, nodes, state: file, createdAt: new Date() };
      const [snap] = await trx
        .insert(s.graphSnapshots)
        .values({ projectId, name: "Autosave", isAutosave: true, ...values })
        .onConflictDoUpdate({ target: s.graphSnapshots.projectId, targetWhere: sql`${s.graphSnapshots.isAutosave}`, set: values })
        .returning();
      await trx.update(s.projects).set({ updatedAt: new Date() }).where(eq(s.projects.id, projectId));
      return {
        id: snap.id,
        name: snap.name,
        isAutosave: true,
        createdAt: unix(snap.createdAt)!,
        addressCount: file.graph.addresses.length,
        transactionCount: file.graph.txids.length,
        viewMode: snap.viewMode,
      };
    });
  }

  async getSnapshot(projectId: string, snapshotId: string): Promise<{ name: string; createdAt: number; state: unknown } | null> {
    const [r] = await this.db
      .select({ name: s.graphSnapshots.name, createdAt: s.graphSnapshots.createdAt, state: s.graphSnapshots.state })
      .from(s.graphSnapshots)
      .where(and(eq(s.graphSnapshots.id, snapshotId), eq(s.graphSnapshots.projectId, projectId)));
    return r ? { name: r.name, createdAt: unix(r.createdAt)!, state: r.state } : null;
  }

  async deleteSnapshot(projectId: string, snapshotId: string): Promise<boolean> {
    const r = await this.db
      .delete(s.graphSnapshots)
      .where(and(eq(s.graphSnapshots.id, snapshotId), eq(s.graphSnapshots.projectId, projectId)))
      .returning({ id: s.graphSnapshots.id });
    return r.length > 0;
  }
}
