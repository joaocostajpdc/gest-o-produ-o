import { Request, Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireFeature } from "../config/featureReleases";
import { requireAuth } from "../middleware/auth";
import { clientScope, getPortfolio, readAssignments } from "../services/clientAccess";
import { prospectScope, scopedProspect } from "../services/prospectAccess";
import { asyncHandler } from "../utils/asyncHandler";

// ============================================================================
// Prospeção comercial (pedido do utilizador de 2026-12-23): potenciais
// clientes, com orçamentos e notas na ficha lateral, como nos Clientes.
// Acesso em services/prospectAccess.ts; fora do âmbito responde 404.
// ============================================================================

export const prospectsRouter = Router();
prospectsRouter.use(requireAuth);
prospectsRouter.use(requireFeature("prospecao"));

const NOT_FOUND = { error: "Contacto não encontrado." };
const STATUSES = ["NOVO", "CONTACTADO", "VISITA", "PROPOSTA", "GANHO", "PERDIDO"] as const;

const text = (max: number) =>
  z.string().trim().max(max).nullish().transform((v) => (v === undefined ? undefined : v || null));
const fields = z.object({
  name: z.string().trim().min(1).max(200),
  taxNumber: text(30),
  contactName: text(200),
  email: text(200),
  phone: text(50),
  zone: text(100),
  source: text(100),
  status: z.enum(STATUSES).optional(),
  nextAction: text(300),
  nextActionAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => (v ? new Date(v) : v)),
  ownerId: z.string().optional(),
});

/** Quem pode ser responsável: administradores e utilizadores marcados como comerciais. */
async function possibleOwners() {
  const assignments = await readAssignments();
  return prisma.user.findMany({
    where: { active: true, OR: [{ role: "ADMINISTRADOR" }, { id: { in: [...assignments.keys()] } }] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/** Só o administrador escolhe o responsável; undefined = sem alteração, null = inválido. */
async function ownerFrom(req: Request, ownerId: string | undefined) {
  if (req.user!.role !== "ADMINISTRADOR" || !ownerId) return undefined;
  return (await possibleOwners()).some((u) => u.id === ownerId) ? ownerId : null;
}

prospectsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const [rows, users, owners] = await Promise.all([
      prisma.prospect.findMany({ where: await prospectScope(req.user), orderBy: { name: "asc" } }),
      prisma.user.findMany({ select: { id: true, name: true } }),
      req.user!.role === "ADMINISTRADOR" ? possibleOwners() : [],
    ]);
    const names = new Map(users.map((u) => [u.id, u.name]));
    const canCreate = (await getPortfolio(req.user)).kind !== "NONE";
    res.json({ items: rows.map((r) => ({ ...r, ownerName: names.get(r.ownerId) ?? null })), owners, canCreate });
  })
);

prospectsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    if ((await getPortfolio(req.user)).kind === "NONE") {
      return res.status(403).json({ error: "Só comerciais e administradores podem criar contactos de prospeção." });
    }
    const { ownerId, ...data } = fields.parse(req.body);
    const owner = await ownerFrom(req, ownerId);
    if (owner === null) return res.status(400).json({ error: "Responsável inválido." });
    res.status(201).json(await prisma.prospect.create({ data: { ...data, ownerId: owner ?? req.user!.id } }));
  })
);

prospectsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    res.json(p);
  })
);

prospectsRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    const { ownerId, ...data } = fields.partial().parse(req.body);
    const owner = await ownerFrom(req, ownerId);
    if (owner === null) return res.status(400).json({ error: "Responsável inválido." });
    res.json(await prisma.prospect.update({ where: { id: p.id }, data: { ...data, ownerId: owner } }));
  })
);

prospectsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    // os orçamentos ficam; só perdem a ligação
    await prisma.$transaction([
      prisma.$executeRaw`UPDATE "orcamentos" SET data = data - 'prospectId' WHERE data ->> 'prospectId' = ${p.id}`,
      prisma.prospect.delete({ where: { id: p.id } }),
    ]);
    res.status(204).end();
  })
);

// Orçamentos ------------------------------------------------------------------
type OrcRow = { id: string; num: string | null; date: string | null; estado: string | null; cliente: string | null; nif: string; base: number | null; prospectId: string | null };

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

async function loadOrcamentos(): Promise<OrcRow[]> {
  return prisma.$queryRaw<OrcRow[]>`
    SELECT id, data ->> 'num' AS num, data ->> 'data' AS date, data ->> 'estado' AS estado,
           data #>> '{cliente,nome}' AS cliente,
           regexp_replace(COALESCE(data #>> '{cliente,nif}', ''), '[^0-9]', '', 'g') AS nif,
           CASE WHEN jsonb_typeof(data #> '{totais,base}') = 'number' THEN (data #>> '{totais,base}')::float8 END AS base,
           data ->> 'prospectId' AS "prospectId"
    FROM "orcamentos" ORDER BY "createdAt" DESC`;
}

/** NIFs de clientes fora da carteira do utilizador: esses orçamentos nunca aparecem aqui. */
async function foreignNifs(req: Request): Promise<Set<string>> {
  const scope = await clientScope(req.user);
  if (Object.keys(scope).length === 0) return new Set();
  const rows = await prisma.client.findMany({ where: { taxNumber: { not: null }, NOT: scope }, select: { taxNumber: true } });
  return new Set(rows.map((r) => digits(r.taxNumber)).filter(Boolean));
}

prospectsRouter.get(
  "/:id/orcamentos",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    const [all, foreign] = await Promise.all([loadOrcamentos(), foreignNifs(req)]);
    const nif = digits(p.taxNumber);
    const items = all
      .filter((o) => o.prospectId === p.id || (!o.prospectId && nif !== "" && o.nif === nif && !foreign.has(nif)))
      .map((o) => ({ ...o, linked: o.prospectId === p.id }));
    // orçamentos ainda sem contacto, para associar à mão
    const shown = new Set(items.map((o) => o.id));
    const available = all.filter((o) => !o.prospectId && !shown.has(o.id) && !foreign.has(o.nif));
    res.json({ items, available });
  })
);

prospectsRouter.put(
  "/:id/orcamentos/:orcId",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    const orc = (await loadOrcamentos()).find((o) => o.id === req.params.orcId);
    if (!orc || (await foreignNifs(req)).has(orc.nif)) return res.status(404).json({ error: "Orçamento não encontrado." });
    const n = await prisma.$executeRaw`
      UPDATE "orcamentos" SET data = jsonb_set(data, '{prospectId}', to_jsonb(${p.id}::text))
      WHERE id = ${orc.id} AND (data ->> 'prospectId' IS NULL OR data ->> 'prospectId' = ${p.id})`;
    if (!n) return res.status(409).json({ error: "Este orçamento já está associado a outro contacto." });
    res.status(204).end();
  })
);

prospectsRouter.delete(
  "/:id/orcamentos/:orcId",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    await prisma.$executeRaw`UPDATE "orcamentos" SET data = data - 'prospectId' WHERE id = ${req.params.orcId} AND data ->> 'prospectId' = ${p.id}`;
    res.status(204).end();
  })
);

// Notas (mesmas regras das notas de cliente) ------------------------------------
prospectsRouter.get(
  "/:id/notas",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    res.json(await prisma.prospectNote.findMany({ where: { prospectId: p.id }, orderBy: [{ pinned: "desc" }, { createdAt: "desc" }] }));
  })
);

prospectsRouter.post(
  "/:id/notas",
  asyncHandler(async (req, res) => {
    const p = await scopedProspect(req.user, req.params.id);
    if (!p) return res.status(404).json(NOT_FOUND);
    const content = String(req.body?.content ?? "").trim();
    if (!content) return res.status(400).json({ error: "A nota está vazia." });
    const note = await prisma.prospectNote.create({
      data: { prospectId: p.id, authorId: req.user!.id, authorName: req.user!.name, content: content.slice(0, 5000), pinned: !!req.body?.pinned },
    });
    res.status(201).json(note);
  })
);

async function scopedNote(req: Request) {
  const p = await scopedProspect(req.user, req.params.id);
  return p && prisma.prospectNote.findFirst({ where: { id: req.params.noteId, prospectId: p.id } });
}
const canEdit = (req: Request, note: { authorId: string | null }) => req.user!.role === "ADMINISTRADOR" || note.authorId === req.user!.id;

prospectsRouter.patch(
  "/:id/notas/:noteId",
  asyncHandler(async (req, res) => {
    const note = await scopedNote(req);
    if (!note) return res.status(404).json({ error: "Nota não encontrada." });
    const data: { pinned?: boolean; content?: string } = {};
    if (typeof req.body?.pinned === "boolean") data.pinned = req.body.pinned;
    if (typeof req.body?.content === "string") {
      if (!canEdit(req, note)) return res.status(403).json({ error: "Só o autor ou um administrador pode editar esta nota." });
      data.content = req.body.content.trim().slice(0, 5000);
      if (!data.content) return res.status(400).json({ error: "A nota está vazia." });
    }
    res.json(await prisma.prospectNote.update({ where: { id: note.id }, data }));
  })
);

prospectsRouter.delete(
  "/:id/notas/:noteId",
  asyncHandler(async (req, res) => {
    const note = await scopedNote(req);
    if (!note) return res.status(404).json({ error: "Nota não encontrada." });
    if (!canEdit(req, note)) return res.status(403).json({ error: "Só o autor ou um administrador pode eliminar esta nota." });
    await prisma.prospectNote.delete({ where: { id: note.id } });
    res.status(204).end();
  })
);
