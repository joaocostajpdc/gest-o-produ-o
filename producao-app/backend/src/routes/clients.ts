import { Request, Router } from "express";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { requireFeature } from "../config/featureReleases";
import { asyncHandler } from "../utils/asyncHandler";
import type { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../middleware/auth";
import {
  analyzePurchasePatterns,
  isAlert,
  loadClientPurchaseLines,
  syncOpportunities,
} from "../services/clientPurchasePatterns";

// ============================================================================
// Clientes (importados do Goldylocks via sincronização).
// Acesso à área comercial gated pela feature "clientes".
// A rota GET / (lista simples) continua acessível a quem tem serviceOrders:read,
// para preencher filtros de OS — sem requireFeature.
// ============================================================================

export const clientsRouter = Router();
clientsRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// Lista simples — usada para preencher filtros em OS e outros ecrãs.
// Não requer feature "clientes", só autenticação.
// ---------------------------------------------------------------------------
clientsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json(await prisma.client.findMany({ orderBy: { name: "asc" } }));
  })
);

// ---------------------------------------------------------------------------
// Área comercial — tudo abaixo requer feature "clientes"
// ---------------------------------------------------------------------------
clientsRouter.use("/comercial", requireFeature("clientes"));

// ---------------------------------------------------------------------------
// Segurança (2026-12-11): cada comercial só acede aos clientes que lhe estão
// atribuídos. A atribuição existente é client.comercial (nome do comercial,
// sincronizado do Goldylocks). Regras:
//  - ADMINISTRADOR vê todos (permissões administrativas preservadas);
//  - os restantes veem os clientes cujo "comercial" coincide com o seu nome
//    (sem distinguir maiúsculas/acentos), ou com os nomes que o administrador
//    lhes atribuir em app_settings "clientes.comerciais" ({ userId: [nomes] };
//    "*" dá acesso a todos).
// Aplica-se a todas as rotas /comercial: lista, filtros, analytics, ficha,
// atividade, gráfico, notas, material regular e oportunidades. Um cliente
// fora do âmbito responde 404, mesmo alterando o id no URL.
// ---------------------------------------------------------------------------
const ASSIGN_KEY = "clientes.comerciais";

export const normName = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

async function assignedNames(user: AuthenticatedUser): Promise<string[] | "ALL"> {
  if (user.role === "ADMINISTRADOR") return "ALL";
  const row = await prisma.appSetting.findUnique({ where: { key: ASSIGN_KEY } });
  const map = (row?.value ?? {}) as Record<string, unknown>;
  const custom = map[user.id];
  const names = Array.isArray(custom) ? custom.filter((x): x is string => typeof x === "string") : [user.name];
  if (names.includes("*")) return "ALL";
  return names.map(normName).filter(Boolean);
}

/** Filtro Prisma com os clientes do utilizador ({} = todos). */
export async function clientScope(user: AuthenticatedUser | undefined): Promise<Prisma.ClientWhereInput> {
  if (!user) return { id: "__none__" };
  const names = await assignedNames(user);
  if (names === "ALL") return {};
  const rows = await prisma.client.findMany({
    where: { comercial: { not: null } },
    select: { comercial: true },
    distinct: ["comercial"],
  });
  const raw = rows.map((r) => r.comercial as string).filter((c) => names.includes(normName(c)));
  return { comercial: { in: raw } };
}

/** Cliente pelo id, apenas se pertencer ao âmbito do utilizador. */
async function scopedClient(user: AuthenticatedUser | undefined, id: string) {
  const scope = await clientScope(user);
  return prisma.client.findFirst({ where: { AND: [{ id }, scope] } });
}

const NOT_FOUND = { error: "Cliente não encontrado." };

// Atribuições comercial/utilizador — só administrador.
clientsRouter.get(
  "/comercial/atribuicoes",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Apenas administradores." });
    const [row, users] = await Promise.all([
      prisma.appSetting.findUnique({ where: { key: ASSIGN_KEY } }),
      prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
    ]);
    res.json({ map: row?.value ?? {}, users });
  })
);

clientsRouter.put(
  "/comercial/atribuicoes",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Apenas administradores." });
    const body = (req.body?.map ?? {}) as Record<string, unknown>;
    const map: Record<string, string[]> = {};
    for (const [uid, v] of Object.entries(body)) {
      if (!Array.isArray(v)) continue;
      const names = v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean);
      if (names.length) map[uid] = names;
    }
    await prisma.appSetting.upsert({
      where: { key: ASSIGN_KEY },
      create: { key: ASSIGN_KEY, value: map, updatedById: req.user.id },
      update: { value: map, updatedById: req.user.id },
    });
    res.json({ map });
  })
);

// GET /clients/comercial — lista com filtros
clientsRouter.get(
  "/comercial",
  asyncHandler(async (req, res) => {
    const { zona, comercial, status, q } = req.query as Record<string, string>;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: Record<string, any> = { AND: [await clientScope(req.user)] };

    if (zona) where.zone = zona;
    if (comercial) where.comercial = comercial;
    if (status) where.status = status;
    if (q) {
      where.OR = [
        { name: { contains: q, mode: "insensitive" } },
        { taxNumber: { contains: q, mode: "insensitive" } },
        { email: { contains: q, mode: "insensitive" } },
        { phone: { contains: q, mode: "insensitive" } },
      ];
    }

    const clients = await prisma.client.findMany({
      where,
      orderBy: { name: "asc" },
      select: {
        id: true,
        externalId: true,
        name: true,
        taxNumber: true,
        email: true,
        phone: true,
        mobile: true,
        zone: true,
        comercial: true,
        status: true,
        newsletter: true,
        creditlimit: true,
        whatsappactive: true,
        syncedAt: true,
        _count: { select: { serviceOrders: true } },
      },
    });

    res.json(clients);
  })
);

// GET /clients/comercial/meta — valores únicos para filtros dropdown
clientsRouter.get(
  "/comercial/meta",
  asyncHandler(async (req, res) => {
    const scope = await clientScope(req.user);
    const [zonas, comerciais, statuses] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (prisma.client as any).findMany({
        where: { AND: [scope, { zone: { not: null } }] },
        select: { zone: true },
        distinct: ["zone"],
        orderBy: { zone: "asc" },
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (prisma.client as any).findMany({
        where: { AND: [scope, { comercial: { not: null } }] },
        select: { comercial: true },
        distinct: ["comercial"],
        orderBy: { comercial: "asc" },
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (prisma.client as any).findMany({
        where: { AND: [scope, { status: { not: null } }] },
        select: { status: true },
        distinct: ["status"],
        orderBy: { status: "asc" },
      }),
    ]);

    res.json({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      zonas: zonas.map((r: any) => r.zone).filter(Boolean),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      comerciais: comerciais.map((r: any) => r.comercial).filter(Boolean),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      statuses: statuses.map((r: any) => r.status).filter(Boolean),
    });
  })
);

// GET /clients/comercial/analytics — totais de encomendas por cliente / zona / comercial + tendência mensal
clientsRouter.get(
  "/comercial/analytics",
  asyncHandler(async (req, res) => {
    const { periodo } = req.query as Record<string, string>;

    // Calcular data de início com base no período
    let dataInicio: Date | undefined;
    const agora = new Date();
    if (periodo === "mes") {
      dataInicio = new Date(agora.getFullYear(), agora.getMonth(), 1);
    } else if (periodo === "trimestre") {
      dataInicio = new Date(agora.getFullYear(), agora.getMonth() - 2, 1);
    } else if (periodo === "ano") {
      dataInicio = new Date(agora.getFullYear(), 0, 1);
    }
    // "tudo" ou omitido => sem filtro

    const scope = await clientScope(req.user);
    const scoped = Object.keys(scope).length > 0;
    const whereOS: Prisma.ServiceOrderWhereInput = {
      ...(dataInicio ? { createdAt: { gte: dataInicio } } : {}),
      ...(scoped ? { client: scope } : {}),
    };

    // Totais de OS por cliente
    const porCliente = await prisma.serviceOrder.groupBy({
      by: ["clientId"],
      where: whereOS,
      _count: { id: true },
      orderBy: { _count: { id: "desc" } },
      take: 20,
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clientIds = porCliente.map((r: any) => r.clientId).filter((id: any): id is string => !!id);
    const clientNames = await prisma.client.findMany({
      where: { id: { in: clientIds } },
      select: { id: true, name: true, zone: true, comercial: true },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nameMap = Object.fromEntries(clientNames.map((c: any) => [c.id, c]));

    // Totais por zona e comercial (filtrados pelo período)
    const osComCliente = await prisma.serviceOrder.findMany({
      where: whereOS, // clientId é obrigatório no schema (o antigo `not: null` falhava no Prisma)
      select: {
        client: { select: { zone: true, comercial: true } },
      },
    });

    const porZona: Record<string, number> = {};
    const porComercial: Record<string, number> = {};
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const os of osComCliente as any[]) {
      const zona = os.client?.zone ?? "Sem zona";
      const com = os.client?.comercial ?? "Sem comercial";
      porZona[zona] = (porZona[zona] ?? 0) + 1;
      porComercial[com] = (porComercial[com] ?? 0) + 1;
    }

    // Tendência mensal — últimos 6 meses (independente do filtro período)
    const seisMesesAtras = new Date(agora.getFullYear(), agora.getMonth() - 5, 1);
    let tendenciaRaw: { mes: Date; total: bigint | number }[];
    if (!scoped) {
      tendenciaRaw = await prisma.$queryRaw<{ mes: Date; total: bigint }[]>`
        SELECT DATE_TRUNC('month', "createdAt") as mes, COUNT(*) as total
        FROM "service_orders"
        WHERE "createdAt" >= ${seisMesesAtras}
        GROUP BY mes
        ORDER BY mes ASC
      `;
    } else {
      const os = await prisma.serviceOrder.findMany({
        where: { createdAt: { gte: seisMesesAtras }, client: scope },
        select: { createdAt: true },
      });
      const m = new Map<number, number>();
      for (const o of os) {
        const k = new Date(o.createdAt.getFullYear(), o.createdAt.getMonth(), 1).getTime();
        m.set(k, (m.get(k) ?? 0) + 1);
      }
      tendenciaRaw = [...m.entries()].sort(([a], [b]) => a - b).map(([k, total]) => ({ mes: new Date(k), total }));
    }

    // KPIs globais (sem filtro de período — refletem o estado atual)
    const [totalClientesAtivos, totalOSGlobal] = await Promise.all([
      prisma.client.count({ where: { AND: [scope, { serviceOrders: { some: {} } }] } }),
      prisma.serviceOrder.count({ where: scoped ? { client: scope } : {} }),
    ]);

    // Total OS no período
    const totalOSPeriodo = await prisma.serviceOrder.count({ where: whereOS });

    res.json({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      porCliente: porCliente.map((r: any) => ({
        clientId: r.clientId,
        name: r.clientId ? (nameMap[r.clientId]?.name ?? "Desconhecido") : "Sem cliente",
        zone: r.clientId ? (nameMap[r.clientId]?.zone ?? null) : null,
        comercial: r.clientId ? (nameMap[r.clientId]?.comercial ?? null) : null,
        totalOS: r._count.id,
      })),
      porZona: Object.entries(porZona)
        .map(([zona, total]) => ({ zona, total }))
        .sort((a, b) => b.total - a.total),
      porComercial: Object.entries(porComercial)
        .map(([comercial, total]) => ({ comercial, total }))
        .sort((a, b) => b.total - a.total),
      tendenciaMensal: tendenciaRaw.map((r) => ({
        mes: r.mes,
        total: Number(r.total),
      })),
      kpis: {
        totalOSPeriodo,
        totalOSGlobal,
        totalClientesAtivos,
        mediaOSporCliente: totalClientesAtivos > 0 ? Math.round(totalOSGlobal / totalClientesAtivos * 10) / 10 : 0,
      },
    });
  })
);

// ---------------------------------------------------------------------------
// Oportunidades comerciais — material regular em atraso dos clientes do
// utilizador. Nada é enviado nem encomendado automaticamente.
// ---------------------------------------------------------------------------
clientsRouter.get(
  "/comercial/oportunidades",
  asyncHandler(async (req, res) => {
    const scope = await clientScope(req.user);
    const clients = await prisma.client.findMany({ where: scope, select: { id: true, externalId: true } });
    const limitations = new Set<string>();
    for (const c of clients) {
      const src = await loadClientPurchaseLines(c);
      if (!src.available) {
        limitations.add(src.reason);
        break; // a limitação é a mesma para todos os clientes
      }
      await syncOpportunities(c.id, analyzePurchasePatterns(src.lines, { pendingByArticle: src.pendingByArticle }));
    }
    const now = new Date();
    const rows = await prisma.clientOpportunity.findMany({
      where: {
        client: scope,
        status: { not: "RESOLVIDA" },
        OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }, { status: { not: "ADIADA" } }],
      },
      include: { client: { select: { id: true, name: true, comercial: true } } },
      orderBy: { expectedAt: "asc" },
    });
    res.json({
      available: limitations.size === 0,
      limitations: [...limitations],
      items: rows.map((o) => ({
        ...o,
        daysLate: Math.max(0, Math.floor((now.getTime() - o.expectedAt.getTime()) / 86_400_000)),
      })),
    });
  })
);

// PATCH /clients/comercial/oportunidades/:oppId — contactado / adiar / observações
clientsRouter.patch(
  "/comercial/oportunidades/:oppId",
  asyncHandler(async (req, res) => {
    const scope = await clientScope(req.user);
    const opp = await prisma.clientOpportunity.findFirst({ where: { id: req.params.oppId, client: scope } });
    if (!opp) return res.status(404).json({ error: "Oportunidade não encontrada." });
    const { action, until, notes } = (req.body ?? {}) as { action?: string; until?: string; notes?: string };
    const data: Prisma.ClientOpportunityUpdateInput = {};
    if (action === "contactado") {
      data.status = "CONTACTADA";
      data.contactedAt = new Date();
      data.contactedById = req.user!.id;
    } else if (action === "adiar") {
      const d = until ? new Date(until) : new Date(Date.now() + 7 * 86_400_000);
      if (Number.isNaN(d.getTime())) return res.status(400).json({ error: "Data inválida." });
      data.status = "ADIADA";
      data.snoozedUntil = d;
    } else if (action === "reabrir") {
      data.status = "ABERTA";
      data.snoozedUntil = null;
    } else if (action && action !== "observacao") {
      return res.status(400).json({ error: "Ação inválida." });
    }
    if (typeof notes === "string") data.notes = notes.slice(0, 2000);
    res.json(await prisma.clientOpportunity.update({ where: { id: opp.id }, data }));
  })
);

// GET /clients/comercial/:id — detalhe de um cliente com OS associadas
clientsRouter.get(
  "/comercial/:id",
  asyncHandler(async (req, res) => {
    const allowed = await scopedClient(req.user, req.params.id);
    if (!allowed) return res.status(404).json(NOT_FOUND);
    const client = await prisma.client.findUnique({
      where: { id: allowed.id },
      include: {
        serviceOrders: {
          orderBy: { createdAt: "desc" },
          take: 50,
          select: {
            id: true,
            externalId: true,
            status: true,
            createdAt: true,
            specifications: true,
          },
        },
      },
    });
    if (!client) return res.status(404).json({ error: "Cliente não encontrado." });
    res.json(client);
  })
);

// ---------------------------------------------------------------------------
// Ficha de cliente — atividade (documentos), valores, notas e material
// regular. Todas validam primeiro a atribuição do cliente ao utilizador.
// ---------------------------------------------------------------------------
const PENDING_OS = ["NAO_INICIADA", "EM_PRODUCAO", "SUSPENSA"] as const;

type OrcData = { num?: string; data?: string; estado?: string; validade?: string; cliente?: { nome?: string; nif?: string }; totais?: { base?: number; total?: number } };
const onlyDigits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

// GET /clients/comercial/:id/atividade
clientsRouter.get(
  "/comercial/:id/atividade",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);

    const [pendingOrders, faturas, encomendas] = await Promise.all([
      prisma.serviceOrder.findMany({
        where: { clientId: client.id, status: { in: [...PENDING_OS] } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true, externalId: true, status: true, createdAt: true, deadlineAt: true, specifications: true,
          product: { select: { name: true } },
        },
      }),
      prisma.salesDocument.findMany({
        where: { kind: "FATURACAO", clientCode: client.externalId },
        orderBy: { date: "desc" },
        take: 100,
        select: { id: true, docType: true, docNumber: true, date: true, net: true, total: true },
      }),
      prisma.salesDocument.findMany({
        where: { kind: "ENCOMENDAS", clientCode: client.externalId },
        orderBy: { date: "desc" },
        take: 50,
        select: { id: true, docType: true, docNumber: true, date: true, net: true, total: true },
      }),
    ]);

    // Orçamentos: pelo NIF, só quando identifica um único cliente.
    let orcamentos: { id: string; num: string | null; date: string | null; estado: string | null; base: number | null; total: number | null }[] = [];
    let orcamentosNota: string | null = null;
    const nif = onlyDigits(client.taxNumber);
    if (!nif) orcamentosNota = "Cliente sem NIF: não é possível associar orçamentos.";
    else {
      const sameNif = (await prisma.client.findMany({ where: { taxNumber: { not: null } }, select: { taxNumber: true } }))
        .filter((c) => onlyDigits(c.taxNumber) === nif).length;
      if (sameNif > 1) orcamentosNota = "Há mais de um cliente com este NIF: associação de orçamentos ambígua.";
      else {
        const rows = await prisma.$queryRaw<{ id: string; data: OrcData }[]>`
          SELECT id, data FROM "orcamentos"
          WHERE regexp_replace(COALESCE(data #>> '{cliente,nif}', ''), '[^0-9]', '', 'g') = ${nif}
          ORDER BY "createdAt" DESC LIMIT 50`;
        orcamentos = rows.map((r) => ({
          id: r.id,
          num: r.data?.num ?? null,
          date: r.data?.data ?? null,
          estado: r.data?.estado ?? null,
          base: typeof r.data?.totais?.base === "number" ? r.data.totais.base : null,
          total: typeof r.data?.totais?.total === "number" ? r.data.totais.total : null,
        }));
      }
    }

    res.json({
      clientId: client.id,
      encomendasPendentes: pendingOrders,
      // C.S.: não foi identificada uma entidade local correspondente.
      csPendentes: { available: false, items: [], nota: "Sem entidade local identificada para C.S. (a confirmar)." },
      faturas,
      encomendasHistoricas: encomendas,
      orcamentos,
      orcamentosNota,
    });
  })
);

// GET /clients/comercial/:id/valores?meses=3|6|12 — faturação líquida mensal
clientsRouter.get(
  "/comercial/:id/valores",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const meses = [3, 6, 12].includes(Number(req.query.meses)) ? Number(req.query.meses) : 12;
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - meses + 1, 1));
    const prevStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2 * meses + 1, 1));
    // net já vem com sinal negativo nas notas de crédito; documentos anulados não são importados.
    const docs = await prisma.salesDocument.findMany({
      where: { kind: "FATURACAO", clientCode: client.externalId, date: { gte: prevStart } },
      select: { date: true, net: true },
    });
    const monthly: { mes: string; net: number }[] = [];
    for (let i = 0; i < meses; i++) {
      const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
      monthly.push({ mes: d.toISOString().slice(0, 7), net: 0 });
    }
    let total = 0;
    let anterior = 0;
    for (const d of docs) {
      if (d.date >= start) {
        total += d.net;
        const m = monthly.find((x) => x.mes === d.date.toISOString().slice(0, 7));
        if (m) m.net += d.net;
      } else anterior += d.net;
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    res.json({
      meses,
      mensal: monthly.map((m) => ({ ...m, net: r2(m.net) })),
      total: r2(total),
      anterior: r2(anterior),
      variacao: anterior !== 0 ? r2(((total - anterior) / Math.abs(anterior)) * 100) : null,
      // As OS não têm valor monetário local.
      encomendasPendentesValor: null,
    });
  })
);

// Notas do cliente ------------------------------------------------------------
clientsRouter.get(
  "/comercial/:id/notas",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    res.json(
      await prisma.clientNote.findMany({
        where: { clientId: client.id },
        orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
      })
    );
  })
);

clientsRouter.post(
  "/comercial/:id/notas",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const content = String(req.body?.content ?? "").trim();
    if (!content) return res.status(400).json({ error: "A nota está vazia." });
    const note = await prisma.clientNote.create({
      data: {
        clientId: client.id,
        authorId: req.user!.id,
        authorName: req.user!.name,
        content: content.slice(0, 5000),
        pinned: !!req.body?.pinned,
      },
    });
    res.status(201).json(note);
  })
);

async function scopedNote(req: Request) {
  const client = await scopedClient(req.user, req.params.id);
  if (!client) return null;
  return prisma.clientNote.findFirst({ where: { id: req.params.noteId, clientId: client.id } });
}
const canEditNote = (user: AuthenticatedUser | undefined, note: { authorId: string | null }) =>
  !!user && (user.role === "ADMINISTRADOR" || note.authorId === user.id);

clientsRouter.patch(
  "/comercial/:id/notas/:noteId",
  asyncHandler(async (req, res) => {
    const note = await scopedNote(req);
    if (!note) return res.status(404).json({ error: "Nota não encontrada." });
    const data: Prisma.ClientNoteUpdateInput = {};
    if (typeof req.body?.pinned === "boolean") data.pinned = req.body.pinned;
    if (typeof req.body?.content === "string") {
      if (!canEditNote(req.user, note)) return res.status(403).json({ error: "Só o autor ou um administrador pode editar esta nota." });
      const content = req.body.content.trim();
      if (!content) return res.status(400).json({ error: "A nota está vazia." });
      data.content = content.slice(0, 5000);
    }
    res.json(await prisma.clientNote.update({ where: { id: note.id }, data }));
  })
);

clientsRouter.delete(
  "/comercial/:id/notas/:noteId",
  asyncHandler(async (req, res) => {
    const note = await scopedNote(req);
    if (!note) return res.status(404).json({ error: "Nota não encontrada." });
    if (!canEditNote(req.user, note)) return res.status(403).json({ error: "Só o autor ou um administrador pode eliminar esta nota." });
    await prisma.clientNote.delete({ where: { id: note.id } });
    res.status(204).end();
  })
);

// GET /clients/comercial/:id/material-regular
clientsRouter.get(
  "/comercial/:id/material-regular",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const src = await loadClientPurchaseLines(client);
    if (!src.available) return res.json({ available: false, limitation: src.reason, items: [] });
    const items = analyzePurchasePatterns(src.lines, { pendingByArticle: src.pendingByArticle });
    await syncOpportunities(client.id, items);
    res.json({ available: true, items, alerts: items.filter((i) => isAlert(i.status)).length });
  })
);
