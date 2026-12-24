import { Router } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { ACCESS_PARTS, activeTempAccess, FEATURE_PARTS, FEATURES, FeatureKey, featureAccess, featureAvailable, isFeatureKey, RESTRICTED_FEATURES, setFeatureAccess } from "../config/featureReleases";

// ============================================================================
// Estado do lançamento das funcionalidades novas (ver
// config/featureReleases.ts). Qualquer utilizador autenticado pode consultar
// o estado (para o menu saber o que mostrar); só o ADMINISTRADOR aprova,
// recolhe ou escolhe quem testa uma funcionalidade.
// ============================================================================

export const featuresRouter = Router();
featuresRouter.use(requireAuth);

type Row = Awaited<ReturnType<typeof prisma.featureRelease.findMany>>[number];

function present(key: FeatureKey, rows: Row[], user: { id: string; role: string }, temp: ReadonlyMap<string, Date> = new Map(), pedidos: ReadonlyMap<string, string> = new Map()) {
  const isAdmin = user.role === "ADMINISTRADOR";
  const access = featureAccess(key, rows);
  const parts = FEATURE_PARTS[key];
  return {
    key,
    name: FEATURES[key],
    restricted: RESTRICTED_FEATURES.has(key),
    released: parts ? parts.every((p) => featureAccess(p, rows).released) : access.released,
    available: featureAvailable(key, rows, user, temp),
    releasedAt: access.releasedAt,
    // Área feita de separadores: o acesso dá-se em cada um deles.
    ...(parts ? { parts } : {}),
    // Partes que aparecem no menu mesmo sem acesso, com o último pedido feito.
    part: ACCESS_PARTS.has(key) || !!parts,
    accessUntil: !isAdmin && !access.released && !access.testerUserIds.includes(user.id) ? temp.get(key) ?? null : null,
    request: pedidos.get(key) ?? null,
    // A lista de quem testa só é mostrada ao administrador.
    ...(isAdmin ? { testerUserIds: parts ? [...new Set(parts.flatMap((p) => featureAccess(p, rows).testerUserIds))] : access.testerUserIds } : {}),
  };
}

featuresRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const [rows, temp, pedidos] = await Promise.all([
      prisma.featureRelease.findMany(),
      activeTempAccess(user.id),
      prisma.accessRequest.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } }),
    ]);
    const ultimo = new Map(pedidos.map((r) => [r.featureKey, r.status]));
    res.json((Object.keys(FEATURES) as FeatureKey[]).map((key) => present(key, rows, user, temp, ultimo)));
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
    await setFeatureAccess(key, { released, testerUserIds }, req.user.id);
    res.json(present(key, await prisma.featureRelease.findMany(), req.user));
  })
);
