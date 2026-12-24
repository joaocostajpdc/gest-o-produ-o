import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ACCESS_PARTS, canUseFeature, endTempAccess, featureAccess, FeatureKey, isFeatureKey, FEATURE_PARTS, setFeatureAccess } from "../config/featureReleases";

// ============================================================================
// Pedidos de acesso (pedido do João de 2026-12-24): quem não tem uma parte da
// Central pede-a, e o administrador dá-a até uma data, para sempre, ou recusa.
// ============================================================================

export const accessRequestsRouter = Router();
accessRequestsRouter.use(requireAuth);

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Só o administrador gere os acessos." });
  next();
}

const untilSchema = z.coerce
  .date()
  .refine((d) => d.getTime() > Date.now(), "Escolhe uma data no futuro.");

// Pedir acesso (qualquer pessoa, para si própria).
accessRequestsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { key } = z.object({ key: z.string() }).parse(req.body);
    if (!isFeatureKey(key) || !ACCESS_PARTS.has(key)) return res.status(400).json({ error: "Não se pode pedir acesso a esta parte." });
    const user = req.user!;
    if (await canUseFeature(key, user)) return res.status(400).json({ error: "Já tens acesso a esta parte." });
    const where = { userId: user.id, featureKey: key, status: "PENDENTE" };
    if (!(await prisma.accessRequest.findFirst({ where }))) await prisma.accessRequest.create({ data: where });
    res.status(201).json({ status: "PENDENTE" });
  })
);

// Pedidos por decidir e acessos temporários em vigor.
accessRequestsRouter.get(
  "/",
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const [pending, temporary] = await Promise.all([
      prisma.accessRequest.findMany({
        where: { status: "PENDENTE", user: { active: true } },
        select: { id: true, featureKey: true, createdAt: true, user: { select: { id: true, name: true } } },
        orderBy: { createdAt: "asc" },
      }),
      prisma.accessRequest.findMany({
        where: { status: "ACEITE", expiresAt: { gt: new Date() } },
        select: { userId: true, featureKey: true, expiresAt: true },
        orderBy: { expiresAt: "asc" },
      }),
    ]);
    res.json({ pending, temporary });
  })
);

/** Dá acesso até uma data (until) ou para sempre (until = null). */
async function grant(userId: string, key: FeatureKey, until: Date | null, adminId: string) {
  const now = new Date();
  if (until) {
    await endTempAccess(key, [userId]);
    await prisma.accessRequest.updateMany({
      where: { userId, featureKey: key, status: "PENDENTE" },
      data: { status: "ACEITE", decidedAt: now, decidedById: adminId },
    });
    await prisma.accessRequest.create({ data: { userId, featureKey: key, status: "ACEITE", expiresAt: until, decidedAt: now, decidedById: adminId } });
    return;
  }
  const atual = featureAccess(key, await prisma.featureRelease.findMany());
  await setFeatureAccess(key, { testerUserIds: [...atual.testerUserIds, userId] }, adminId);
  await endTempAccess(key, [userId]);
}

// Dar acesso a uma pessoa sem ela ter pedido, ou terminar um temporário.
accessRequestsRouter.put(
  "/acesso",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { userId, key, until } = z.object({ userId: z.string(), key: z.string(), until: untilSchema.nullable() }).parse(req.body);
    if (!isFeatureKey(key) || FEATURE_PARTS[key]) return res.status(400).json({ error: "Parte desconhecida." });
    if (!(await prisma.user.findFirst({ where: { id: userId, active: true } }))) return res.status(404).json({ error: "Utilizador não encontrado." });
    await grant(userId, key, until, req.user!.id);
    res.json({ ok: true });
  })
);

accessRequestsRouter.delete(
  "/acesso/:userId/:key",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { userId, key } = req.params;
    if (!isFeatureKey(key)) return res.status(400).json({ error: "Parte desconhecida." });
    await endTempAccess(key, [userId]);
    res.json({ ok: true });
  })
);

// Decidir um pedido.
accessRequestsRouter.post(
  "/:id/decidir",
  requireAdmin,
  asyncHandler(async (req, res) => {
    const body = z
      .discriminatedUnion("aceitar", [
        z.object({ aceitar: z.literal(true), until: untilSchema.nullable() }),
        z.object({ aceitar: z.literal(false) }),
      ])
      .parse(req.body);
    const pedido = await prisma.accessRequest.findUnique({ where: { id: req.params.id } });
    if (!pedido || pedido.status !== "PENDENTE" || !isFeatureKey(pedido.featureKey)) {
      return res.status(409).json({ error: "Este pedido já foi decidido." });
    }
    if (body.aceitar) await grant(pedido.userId, pedido.featureKey, body.until, req.user!.id);
    else
      await prisma.accessRequest.updateMany({
        where: { id: pedido.id, status: "PENDENTE" },
        data: { status: "RECUSADO", decidedAt: new Date(), decidedById: req.user!.id },
      });
    res.json({ ok: true });
  })
);
