import { z } from "zod";
import { handler, json } from "@/server/api/http";
import { projectRepo } from "@/server/projects";

export const GET = handler(async () => json({ projects: await projectRepo().list() }));

const body = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(2000).optional() });

export const POST = handler(async (request: Request) => {
  const b = body.parse(await request.json().catch(() => ({})));
  return json({ project: await projectRepo().create(b.name, b.description || null) }, { status: 201 });
});
