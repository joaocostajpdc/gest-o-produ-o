import express, { Request, Router } from "express";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { requireFeature } from "../config/featureReleases";
import { asyncHandler } from "../utils/asyncHandler";
import type { Prisma } from "@prisma/client";
import type { AuthenticatedUser } from "../middleware/auth";
import { computePriority, PRIORITY_COLORS, PRIORITY_LABELS } from "../services/priorityService";
import { ASSIGN_KEY, clientScope, getPortfolio, normName, readAssignments, resolvePortfolio, scopedClient } from "../services/clientAccess";
import {
  analyzePurchasePatterns,
  isAlert,
  loadClientPurchaseLines,
  syncOpportunities,
} from "../services/clientPurchasePatterns";
import { CLIENT_OPP_KEY, loadClientOpportunities } from "../services/clientOpportunities";
import { getClientOrders } from "../services/clientOrdersService";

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
  asyncHandler(async (req, res) => {
    // comerciais só recebem os clientes da carteira (a produção mantém a lista completa)
    const p = await getPortfolio(req.user);
    const where = p.kind === "COMERCIAL" ? await clientScope(req.user) : {};
    res.json(await prisma.client.findMany({ where, orderBy: { name: "asc" } }));
  })
);

// ---------------------------------------------------------------------------
// Área comercial — tudo abaixo requer feature "clientes"
// ---------------------------------------------------------------------------
clientsRouter.use("/comercial", requireFeature("clientes"));
// Um acesso por separador (2026-12-23). A listagem inclui a ficha do cliente;
// as atribuições continuam só para o administrador.
clientsRouter.use("/comercial", (req, res, next) => {
  const parte = req.path.split("/")[1];
  if (parte === "atribuicoes") return next();
  const key = parte === "analytics" ? "clientesAnalytics" : parte === "oportunidades" ? "clientesOportunidades" : "clientesListagem";
  return requireFeature(key)(req, res, next);
});

// ---------------------------------------------------------------------------
// Segurança (2026-12-11): cada utilizador só acede aos clientes que lhe estão
// atribuídos. A atribuição existente é client.comercial (nome do comercial,
// sincronizado do Goldylocks). Regras (confirmadas pelo João):
//  - só o ADMINISTRADOR vê todos os clientes; SUPERVISOR e restantes perfis
//    veem apenas os atribuídos;
//  - atribuição explícita pelo administrador em app_settings
//    "clientes.comerciais" ({ userId: [nomes de comercial] }); um nome só
//    pode estar atribuído a um utilizador; "*" não é aceite;
//  - sem atribuição explícita, usa-se o nome do utilizador, mas só se a
//    correspondência for inequívoca: nenhum outro utilizador ativo com o
//    mesmo nome (sem maiúsculas/acentos) e esse nome não atribuído
//    explicitamente a outra pessoa. Caso contrário, não há acesso.
// Aplica-se a todas as rotas /comercial. Um cliente fora do âmbito responde
// 404, mesmo alterando o id no URL.
// ---------------------------------------------------------------------------
// Implementação em services/clientAccess.ts (partilhada com as OS).
const NOT_FOUND = { error: "Cliente não encontrado." };

// Atribuições comercial/utilizador — só administrador.
clientsRouter.get(
  "/comercial/atribuicoes",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Apenas administradores." });
    const [row, users, comerciais, assignments] = await Promise.all([
      prisma.appSetting.findUnique({ where: { key: ASSIGN_KEY } }),
      prisma.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
      prisma.client.groupBy({ by: ["comercial"], where: { comercial: { not: null } }, _count: { _all: true }, orderBy: { comercial: "asc" } }),
      readAssignments(),
    ]);
    const counts = new Map<string, number>();
    for (const c of comerciais) {
      const k = normName(c.comercial as string);
      counts.set(k, (counts.get(k) ?? 0) + c._count._all);
    }
    const usedBy = new Map<string, string[]>();
    const rows = users.map((u) => {
      const p = resolvePortfolio(u, assignments, users);
      const names = p.kind === "COMERCIAL" ? p.names : [];
      for (const n of names) usedBy.set(n, [...(usedBy.get(n) ?? []), u.name]);
      // sugestão (não aplicada): nome do utilizador coincide com um comercial do Goldylocks
      const suggestion = counts.has(normName(u.name)) ? normName(u.name) : null;
      return {
        ...u,
        comercial: p.kind === "COMERCIAL",
        source: p.kind === "COMERCIAL" ? p.source : null,
        names,
        clients: names.reduce((a, n) => a + (counts.get(n) ?? 0), 0),
        suggestion,
      };
    });
    res.json({
      map: row?.value ?? {},
      users: rows,
      comerciais: comerciais.map((c) => ({
        name: c.comercial,
        clients: c._count._all,
        assignedTo: usedBy.get(normName(c.comercial as string)) ?? [],
      })),
    });
  })
);

clientsRouter.put(
  "/comercial/atribuicoes",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Apenas administradores." });
    const body = (req.body?.map ?? {}) as Record<string, unknown>;
    const map: Record<string, string[]> = {};
    const owner = new Map<string, string>();
    const allUsers = await prisma.user.findMany({ select: { id: true, role: true } });
    const validIds = new Set(allUsers.map((u) => u.id));
    const adminIds = new Set(allUsers.filter((u) => u.role === "ADMINISTRADOR").map((u) => u.id));
    for (const [uid, v] of Object.entries(body)) {
      if (!Array.isArray(v)) continue;
      if (!validIds.has(uid) || adminIds.has(uid)) return res.status(400).json({ error: `Utilizador desconhecido: ${uid}` });
      const names = v.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean);
      if (names.some((n) => n.includes("*"))) return res.status(400).json({ error: "O acesso total (*) não é permitido: só administradores veem todos os clientes." });
      for (const n of names) {
        const k = normName(n);
        if (owner.has(k) && owner.get(k) !== uid) return res.status(400).json({ error: `O comercial "${n}" está atribuído a mais de um utilizador.` });
        owner.set(k, uid);
      }
      // lista vazia = comercial marcado, carteira pelo próprio nome (se inequívoco)
      map[uid] = names;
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
    const { zona, comercial, status, q, retirados } = req.query as Record<string, string>;
    // Retirados da lista: só o administrador os vê, com ?retirados=1 (para repor).
    const showArchived = retirados === "1" && req.user?.role === "ADMINISTRADOR";

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const where: Record<string, any> = {
      AND: [await clientScope(req.user), { archivedAt: showArchived ? { not: null } : null }],
    };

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
        paymentTerms: true,
        archivedAt: true,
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
// Oportunidades comerciais — clientes a contactar (só precisa dos totais das
// encomendas) e material regular em atraso (precisa das linhas de artigos). Nada é enviado nem encomendado automaticamente.
// ---------------------------------------------------------------------------
const NO_ARTICLE_LINES =
  "Ainda não há linhas de artigos importadas. Para ver que artigos estão em atraso, importe em Objetivos o relatório de " +
  "encomendas do Goldylocks (XLS ou PDF de linhas) com as colunas Artigo e Quantidade.";

clientsRouter.get(
  "/comercial/oportunidades",
  asyncHandler(async (req, res) => {
    const scope = await clientScope(req.user);
    const clients = await prisma.client.findMany({ where: { AND: [scope, { archivedAt: null }] }, select: { id: true, externalId: true } });
    let withData = 0;
    for (const c of clients) {
      const src = await loadClientPurchaseLines(c);
      if (!src.available) continue;
      withData++;
      await syncOpportunities(c.id, analyzePurchasePatterns(src.lines, { pendingByArticle: src.pendingByArticle }));
    }
    const { dataUntil, byClient } = await loadClientOpportunities(clients);
    const now = new Date();
    const rows = await prisma.clientOpportunity.findMany({
      where: {
        client: scope,
        status: { not: "RESOLVIDA" },
        OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }, { status: { not: "ADIADA" } }],
      },
      include: { client: { select: { id: true, name: true, comercial: true, phone: true, mobile: true } } },
      orderBy: { expectedAt: "asc" },
    });
    res.json({
      available: withData > 0,
      limitations: clients.length && !withData ? [NO_ARTICLE_LINES] : [],
      dataUntil,
      clientes: rows
        .filter((o) => o.articleKey === CLIENT_OPP_KEY && byClient.has(o.clientId))
        .map((o) => ({ ...o, ...byClient.get(o.clientId)! })),
      items: rows.filter((o) => o.articleKey !== CLIENT_OPP_KEY).map((o) => ({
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
// PATCH /clients/comercial/:id/condicoes — condições de pagamento (só administrador)
clientsRouter.patch(
  "/comercial/:id/condicoes",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Apenas administradores." });
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const raw = req.body?.paymentTerms;
    if (raw !== null && typeof raw !== "string") return res.status(400).json({ error: "Valor inválido." });
    const paymentTerms = typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 500) : null;
    const updated = await prisma.client.update({ where: { id: client.id }, data: { paymentTerms }, select: { id: true, paymentTerms: true } });
    res.json(updated);
  })
);

// PATCH /clients/comercial/:id/dados — dados do cliente (só administrador).
// Só altera os campos enviados; "" apaga o valor.
const TEXT_FIELDS = ["taxNumber", "email", "phone", "mobile", "zone", "comercial", "status", "newsletter", "paymentTerms"] as const;
clientsRouter.patch(
  "/comercial/:id/dados",
  asyncHandler(async (req, res) => {
    if (req.user?.role !== "ADMINISTRADOR") return res.status(403).json({ error: "Apenas administradores." });
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const data: Prisma.ClientUpdateInput = {};
    for (const f of TEXT_FIELDS) {
      if (!(f in body)) continue;
      const v = body[f];
      if (v !== null && typeof v !== "string") return res.status(400).json({ error: `Valor inválido: ${f}.` });
      data[f] = typeof v === "string" && v.trim() ? v.trim().slice(0, 500) : null;
    }
    if (typeof data.email === "string" && !/^[^\s@]+@[^\s@]+$/.test(data.email)) return res.status(400).json({ error: "Email inválido." });
    if ("creditlimit" in body) {
      const v = body.creditlimit;
      if (v === null || v === "") data.creditlimit = null;
      else {
        const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/\s/g, "").replace(",", ".")) : NaN;
        if (!Number.isFinite(n) || n < 0) return res.status(400).json({ error: "Plafond inválido." });
        data.creditlimit = n.toFixed(2);
      }
    }
    if ("whatsappactive" in body) {
      const v = body.whatsappactive;
      if (v !== null && typeof v !== "boolean") return res.status(400).json({ error: "Valor inválido: whatsappactive." });
      data.whatsappactive = v;
    }
    if ("archived" in body) {
      if (typeof body.archived !== "boolean") return res.status(400).json({ error: "Valor inválido: archived." });
      data.archivedAt = body.archived ? (client.archivedAt ?? new Date()) : null;
    }
    const updated = await prisma.client.update({
      where: { id: client.id },
      data,
      select: {
        id: true, taxNumber: true, email: true, phone: true, mobile: true, zone: true, comercial: true,
        status: true, newsletter: true, creditlimit: true, whatsappactive: true, paymentTerms: true, archivedAt: true,
      },
    });
    res.json(updated);
  })
);

clientsRouter.get(
  "/comercial/:id/atividade",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);

    const [pendingOS, faturas, encomendas] = await Promise.all([
      prisma.serviceOrder.findMany({
        where: { clientId: client.id, status: { in: [...PENDING_OS] } },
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

    // O.S. pendentes: atrasadas primeiro, depois por prazo (sem prazo no fim).
    const now = new Date();
    const osPendentes = pendingOS
      .map((o) => {
        const priority = computePriority(o.deadlineAt, o.status, now);
        return {
          ...o,
          overdue: !!o.deadlineAt && o.deadlineAt < now,
          priority,
          priorityLabel: priority ? PRIORITY_LABELS[priority] : null,
          priorityColor: priority ? PRIORITY_COLORS[priority] : null,
        };
      })
      .sort(
        (a, b) =>
          Number(b.overdue) - Number(a.overdue) ||
          (a.deadlineAt?.getTime() ?? Infinity) - (b.deadlineAt?.getTime() ?? Infinity) ||
          a.createdAt.getTime() - b.createdAt.getTime()
      );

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
      osPendentes,
      // Encomendas pendentes: ver GET /comercial/:id/encomendas (2026-12-14).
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
      // Encomendas pendentes: documentos de encomendas importados em Objetivos
      // (não as OS), separados do faturado. Ver clientOrdersService.
      encomendasPendentes: (await getClientOrders(client)).summary,
    });
  })
);

// Encomendas do cliente (2026-12-14) -----------------------------------------
// Estado de cada encomenda importada em Objetivos, cruzada com as faturas.
clientsRouter.get(
  "/comercial/:id/encomendas",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const r = await getClientOrders(client);
    res.json({ orders: r.orders, summary: r.summary });
  })
);

// Confirmar / rejeitar (ou desfazer) a correspondência encomenda ↔ fatura.
clientsRouter.post(
  "/comercial/:id/encomendas/correspondencia",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null);
    const order = { docType: str(b.orderDocType), docNumber: str(b.orderDocNumber) };
    const invoice = { docType: str(b.invoiceDocType), docNumber: str(b.invoiceDocNumber) };
    const decision = b.decision === "CONFIRMADA" || b.decision === "REJEITADA" ? b.decision : b.decision === null ? null : undefined;
    if (!order.docType || !order.docNumber || !invoice.docType || !invoice.docNumber || decision === undefined) {
      return res.status(400).json({ error: "Pedido inválido." });
    }
    // os dois documentos têm de ser deste cliente
    const r = await getClientOrders(client);
    const hasOrder = r.orders.some((o) => o.docType === order.docType && o.docNumber === order.docNumber);
    const hasInvoice = r.invoices.some((i) => i.docType === invoice.docType && i.docNumber === invoice.docNumber);
    if (!hasOrder || !hasInvoice) return res.status(404).json({ error: "Documento não encontrado neste cliente." });
    const key = {
      orderDocType_orderDocNumber_invoiceDocType_invoiceDocNumber: {
        orderDocType: order.docType, orderDocNumber: order.docNumber, invoiceDocType: invoice.docType, invoiceDocNumber: invoice.docNumber,
      },
    };
    if (decision === null) await prisma.salesOrderMatch.deleteMany({ where: key.orderDocType_orderDocNumber_invoiceDocType_invoiceDocNumber });
    else {
      const who = { userId: req.user!.id, userName: req.user!.name };
      await prisma.salesOrderMatch.upsert({
        where: key,
        create: { ...key.orderDocType_orderDocNumber_invoiceDocType_invoiceDocNumber, clientCode: client.externalId, decision, ...who },
        update: { decision, ...who },
      });
    }
    const after = await getClientOrders(client);
    res.json({ orders: after.orders, summary: after.summary });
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

// Documentos do cliente (ex.: ficha de abertura) ------------------------------
// O ficheiro vai em bruto no corpo do pedido (application/octet-stream); o nome
// e o tipo vêm em ?name= e ?type=.
const CLIENT_FILE_LIMIT = "20mb";
const CLIENT_FILE_META = {
  id: true, filename: true, mimeType: true, size: true, uploadedById: true, uploadedByName: true, createdAt: true,
} as const;

clientsRouter.get(
  "/comercial/:id/documentos",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    res.json(await prisma.clientFile.findMany({ where: { clientId: client.id }, orderBy: { createdAt: "desc" }, select: CLIENT_FILE_META }));
  })
);

clientsRouter.post(
  "/comercial/:id/documentos",
  express.raw({ type: "application/octet-stream", limit: CLIENT_FILE_LIMIT }),
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "Ficheiro vazio." });
    const filename = String(req.query.name || "ficheiro").slice(0, 200);
    const type = String(req.query.type ?? "").toLowerCase();
    const file = await prisma.clientFile.create({
      data: {
        clientId: client.id,
        filename,
        mimeType: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type.slice(0, 120) : "application/octet-stream",
        size: req.body.length,
        data: req.body,
        uploadedById: req.user!.id,
        uploadedByName: req.user!.name,
      },
      select: CLIENT_FILE_META,
    });
    res.status(201).json(file);
  })
);

clientsRouter.get(
  "/comercial/:id/documentos/:fileId",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const file = await prisma.clientFile.findFirst({ where: { id: req.params.fileId, clientId: client.id } });
    if (!file) return res.status(404).json({ error: "Documento não encontrado." });
    // "attachment" + nosniff: um HTML anexado nunca é executado na origem da app.
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(Buffer.from(file.data));
  })
);

clientsRouter.delete(
  "/comercial/:id/documentos/:fileId",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    const file = await prisma.clientFile.findFirst({ where: { id: req.params.fileId, clientId: client.id }, select: CLIENT_FILE_META });
    if (!file) return res.status(404).json({ error: "Documento não encontrado." });
    if (req.user!.role !== "ADMINISTRADOR" && file.uploadedById !== req.user!.id) {
      return res.status(403).json({ error: "Só quem anexou ou um administrador pode eliminar este documento." });
    }
    await prisma.clientFile.delete({ where: { id: file.id } });
    res.status(204).end();
  })
);

// GET /clients/comercial/:id/material-regular
clientsRouter.get(
  "/comercial/:id/material-regular",
  asyncHandler(async (req, res) => {
    const client = await scopedClient(req.user, req.params.id);
    if (!client) return res.status(404).json(NOT_FOUND);
    // 2026-12-14: linhas dos documentos de Objetivos (encomendas e faturas),
    // com o encomendado separado do faturado e o pendente vindo do cruzamento
    // encomendas ↔ faturas.
    const orders = await getClientOrders(client);
    const src = await loadClientPurchaseLines(client, new Date(), orders.articleKey);
    if (!src.available) return res.json({ available: false, limitation: src.reason, items: [] });
    // Com as compras medidas pelas encomendas, a última encomenda já é a última
    // compra; o "pendente" só conta quando as compras vêm das faturas.
    const patterns = analyzePurchasePatterns(src.lines, { pendingByArticle: src.kind === "FATURACAO" ? orders.pendingByArticle : {} });
    await syncOpportunities(client.id, patterns);
    const byKey = new Map(patterns.map((p) => [p.articleKey, p]));
    const r1 = (n: number) => Math.round(n * 1000) / 1000;
    const items = [...orders.articleTotals.entries()]
      .filter(([, a]) => a.ordered > 0 || a.invoiced > 0)
      .map(([articleKey, a]) => {
        const p = byKey.get(articleKey);
        return {
          ...(p ?? { status: "DADOS_INSUFICIENTES", statusLabel: "Dados insuficientes", habitualQuantity: null, habitualIntervalDays: null, lastQuantity: null, nextExpectedAt: null, daysLate: 0 }),
          articleKey,
          articleRef: a.ref,
          articleName: a.name,
          orderedQty: r1(a.ordered),
          invoicedQty: r1(a.invoiced),
          pendingQty: r1(orders.pendingByArticle[articleKey] ?? 0),
          orderedValue: a.orderedValue,
          invoicedValue: a.invoicedValue,
          purchaseCount: a.dates.size,
          lastPurchaseAt: p?.lastPurchaseAt ?? a.lastAt,
          origin: a.invoiced <= 0 ? "SO_ENCOMENDADO" : a.ordered <= 0 ? "SO_FATURADO" : "ENCOMENDADO_FATURADO",
        };
      });
    const order = ["ATRASO_SIGNIFICATIVO", "EM_ATRASO", "COMPRA_PROXIMA", "ENCOMENDA_PENDENTE", "REGULAR", "DADOS_INSUFICIENTES"];
    items.sort((x, y) => order.indexOf(x.status) - order.indexOf(y.status) || y.invoicedValue + y.orderedValue - (x.invoicedValue + x.orderedValue));
    res.json({ available: true, items, alerts: patterns.filter((i) => isAlert(i.status)).length });
  })
);
