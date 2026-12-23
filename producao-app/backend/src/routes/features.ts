import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { FEATURE_PARTS, FEATURES, FeatureKey, featureAccess, featureAvailable, featureRowKey, isFeatureKey, RESTRICTED_FEATURES } from "../config/featureReleases";

// ============================================================================
// Estado do lançamento das funcionalidades novas (ver
// config/featureReleases.ts). Qualquer utilizador autenticado pode consultar
// o estado (para o menu saber o que mostrar); só o ADMINISTRADOR aprova,
// recolhe ou escolhe quem testa uma funcionalidade.
// ============================================================================

export const featuresRouter = Router();
featuresRouter.use(requireAuth);

type Row = Awaited<ReturnType<typeof prisma.featureRelease.findMany>>[number];

function present(key: FeatureKey, rows: Row[], user: { id: string; role: string }) {
  const isAdmin = user.role === "ADMINISTRADOR";
  const access = featureAccess(key, rows);
  const parts = FEATURE_PARTS[key];
  return {
    key,
    name: FEATURES[key],
    restricted: RESTRICTED_FEATURES.has(key),
    released: parts ? parts.every((p) => featureAccess(p, rows).released) : access.released,
    available: featureAvailable(key, rows, user),
    releasedAt: access.releasedAt,
    // Área feita de separadores: o acesso dá-se em cada um deles.
    ...(parts ? { parts } : {}),
    // A lista de quem testa só é mostrada ao administrador.
    ...(isAdmin ? { testerUserIds: parts ? [...new Set(parts.flatMap((p) => featureAccess(p, rows).testerUserIds))] : access.testerUserIds } : {}),
  };
}

featuresRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const rows = await prisma.featureRelease.findMany();
    res.json((Object.keys(FEATURES) as FeatureKey[]).map((key) => present(key, rows, req.user!)));
  })
);

const updateSchema = z
  .object({
    released: z.boolean().optional(),
    testerUserIds: z.array(z.string()).max(100).optional(),
  })
  .refine((d) => d.released !== undefined || d.testerUserIds !== undefined, "Nada para alterar.");

featuresRouter.put(
  "/:key",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") {
      return res.status(403).json({ error: "Só o administrador pode aprovar funcionalidades novas." });
    }
    const key = req.params.key;
    if (!isFeatureKey(key)) {
      throw new Error("Funcionalidade não encontrada.");
    }
    if (FEATURE_PARTS[key]) {
      return res.status(400).json({ error: "O acesso a esta área dá-se separador a separador." });
    }
    const { released, testerUserIds } = updateSchema.parse(req.body);
    if (released && RESTRICTED_FEATURES.has(key)) {
      return res.status(400).json({ error: "Esta funcionalidade é de acesso restrito e não pode ser lançada para todos." });
    }
    const data = {
      ...(released !== undefined
        ? { released, releasedAt: released ? new Date() : null, releasedById: released ? req.user.id : null }
        : {}),
      ...(testerUserIds !== undefined ? { testerUserIds: [...new Set(testerUserIds)] } : {}),
    };
    // Primeira alteração: parte do acesso em vigor (herdado ou por omissão),
    // para só mudar o que o administrador pediu.
    const atual = featureAccess(key, await prisma.featureRelease.findMany());
    const rowKey = featureRowKey(key);
    await prisma.featureRelease.upsert({
      where: { key: rowKey },
      create: { key: rowKey, released: atual.released, releasedAt: atual.releasedAt, testerUserIds: atual.testerUserIds, ...data },
      update: data,
    });
    res.json(present(key, await prisma.featureRelease.findMany(), req.user));
  })
);
