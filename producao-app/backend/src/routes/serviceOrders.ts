import express, { Router } from "express";
import { z } from "zod";
import { InterruptionReason } from "@prisma/client";
import { prisma } from "../config/prisma";
import { requireAuth } from "../middleware/auth";
import { requirePermission } from "../middleware/permissions";
import { asyncHandler } from "../utils/asyncHandler";
import { denyPortfolioUsers, serviceOrderScope } from "../services/clientAccess";
import { canUseFeature, requireFeature } from "../config/featureReleases";
import { comparePriority, computePriority, PRIORITY_COLORS, PRIORITY_LABELS } from "../services/priorityService";
import { getCurrentProductionMinutes, getStageResidenceMinutes, startProduction } from "../services/timeTrackingService";
import {
  advanceStage,
  enterFirstStage,
  insertStage,
  returnToStage,
  revertToDefaultLine,
  skipStage,
} from "../services/stageFlowService";
import { startInterruption, endInterruption } from "../services/interruptionService";
import {
  importPendingServiceOrders,
  importSingleGoldylocksOrder,
  cancelServiceOrder,
  deleteServiceOrder,
} from "../services/serviceOrderService";
import { parseOrdemServicoPdf } from "../services/goldylocksPdfParser";
import { readSpecBlocks, writeSpecMeasures } from "../services/specMeasures";
import { streamServiceOrderTravelerPdf, TravelerData } from "../services/serviceOrderPdfService";
import { streamServiceOrderTravelerPdfV2 } from "../services/serviceOrderPdfV2Service";
import {
  streamBarcodeLabelPdf,
  streamProductLabelPdf,
  streamPanelLabelPdfV2,
  streamMosquiteiraLabelPdf,
  streamChapasLabelPdf,
  parseChapasLots,
  LabelOrderData,
} from "../services/labelPdfService";
import { PUBLIC_APP_URL } from "../config/publicUrl";
import { notifyOrderEventLater } from "../services/telegramService";
import { getServiceOrderHistory, logHistoryEvent } from "../services/historyService";

export const serviceOrdersRouter = Router();
serviceOrdersRouter.use(requireAuth);
// As OS são usadas por várias áreas: basta ter acesso a uma delas.
serviceOrdersRouter.use(
  requireFeature("ordensServico", "lerCodigo", "materialLacagem", "planeamento", "cutPlans", "glassOrders", "compras", "relatorios", "clientesListagem")
);

// Comerciais só abrem OS dos seus clientes, mesmo pelo URL direto
// (2026-12-11). Aplica-se a todas as rotas /:id. Administradores e
// utilizadores da produção mantêm o acesso atual.
serviceOrdersRouter.param("id", (req, res, next, id) => {
  serviceOrderScope(req.user)
    .then(async (scope) => {
      if (!scope) return next();
      const ok = await prisma.serviceOrder.count({ where: { AND: [{ id: String(id) }, scope] } });
      if (!ok) return res.status(404).json({ error: "Ordem de serviço não encontrada." });
      next();
    })
    .catch(next);
});

const LIST_INCLUDE = {
  client: true,
  product: true,
  currentStageInstance: {
    include: { stage: true, supplier: { include: { leadTimes: true } } },
  },
} as const;

// Data prevista de devolução quando a OS está atualmente na etapa
// "Lacagem" junto de um fornecedor: entrada na etapa + prazo (dias)
// configurado em Fornecedores para [fornecedor, categoria do produto].
// Por agora aplica-se apenas a esta etapa (ver AppProdução — pedido do
// utilizador de 2026-08-19).
const LACAGEM_STAGE_NAME = "Lacagem";

function computeLacagemExpectedReturn(order: any) {
  const csi = order.currentStageInstance;
  if (!csi || csi.stage.name !== LACAGEM_STAGE_NAME || !csi.supplier || !csi.enteredAt) {
    return { expectedReturnAt: null, leadDays: null };
  }
  const leadTime = (csi.supplier.leadTimes as any[] | undefined)?.find(
    (lt) => lt.category === order.product.category
  );
  if (!leadTime) return { expectedReturnAt: null, leadDays: null };
  const expectedReturnAt = new Date(
    new Date(csi.enteredAt).getTime() + leadTime.leadDays * 24 * 60 * 60 * 1000
  ).toISOString();
  return { expectedReturnAt, leadDays: leadTime.leadDays };
}

// Lê o valor de "Acabamento: ..." do texto livre de especificações da OS
// (mesmo formato "Rótulo: valor" já usado nas etiquetas — ver
// labelPdfService.ts). Não há campo estruturado próprio para o acabamento,
// por isso é lido deste texto tal como os restantes campos da etiqueta.
function extractFinish(specifications: string | null | undefined): string | null {
  if (!specifications) return null;
  for (const rawLine of specifications.split("\n")) {
    const match = rawLine.match(/^([^:]+):\s*(.+)$/);
    if (!match) continue;
    if (match[1].trim().toLowerCase() === "acabamento") {
      return match[2].trim().replace(/,\s*$/, "");
    }
  }
  return null;
}

function serializeListItem(order: any, now: Date) {
  const priority = computePriority(order.deadlineAt, order.status, now);
  const { expectedReturnAt, leadDays } = computeLacagemExpectedReturn(order);
  return {
    id: order.id,
    externalId: order.externalId,
    status: order.status,
    client: { id: order.client.id, name: order.client.name, externalId: order.client.externalId },
    product: {
      id: order.product.id,
      name: order.product.name,
      category: order.product.category,
      externalId: order.product.externalId,
      description: order.product.description,
    },
    createdAt: order.createdAt,
    deadlineAt: order.deadlineAt,
    priority,
    priorityLabel: priority ? PRIORITY_LABELS[priority] : null,
    priorityColor: priority ? PRIORITY_COLORS[priority] : null,
    currentStage: order.currentStageInstance
      ? {
          id: order.currentStageInstance.id,
          name: order.currentStageInstance.stage.name,
          supplier: order.currentStageInstance.supplier?.name ?? null,
          residenceMinutes: getStageResidenceMinutes(order.currentStageInstance, now),
          expectedReturnAt,
          leadDays,
        }
      : null,
    productionMinutes: getCurrentProductionMinutes(order, now),
    // Acabamento da encomenda (quando indicado nas Características do
    // Produto) — usado sobretudo para filtrar a listagem de Material em
    // Lacagem.
    finish: extractFinish(order.specifications),
    // Designação/características do artigo — mostradas no painel lateral de
    // consulta rápida (pedido do utilizador de 2026-10-14: "quero que mostre
    // a designação").
    specifications: order.specifications ?? null,
  };
}

serviceOrdersRouter.get(
  "/pending-summary",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const osScope = await serviceOrderScope(req.user);
    const orders = await prisma.serviceOrder.findMany({
      where: { AND: [{ status: { in: ["NAO_INICIADA", "EM_PRODUCAO"] } }, ...(osScope ? [osScope] : [])] },
      orderBy: [{ deadlineAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
      take: 8,
      select: {
        id: true,
        externalId: true,
        status: true,
        deadlineAt: true,
        client: { select: { name: true } },
      },
    });
    const now = new Date();
    res.json(orders.map((order) => {
      const priority = computePriority(order.deadlineAt, order.status, now);
      return {
        ...order,
        priority,
        priorityLabel: priority ? PRIORITY_LABELS[priority] : null,
        priorityColor: priority ? PRIORITY_COLORS[priority] : null,
      };
    }));
  })
);

// ---------------------------------------------------------------------------
// Listagem com filtros: prioridade, etapa, fornecedor, cliente.
// A ordenação por prioridade (mais urgente primeiro, data-limite como
// critério secundário) é sempre aplicada automaticamente.
// ---------------------------------------------------------------------------
serviceOrdersRouter.get(
  "/",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const { status, stageId, supplierId, clientId, priority, search, category } = req.query;

    const where: any = {};
    // Comerciais só veem OS dos seus clientes (2026-12-11).
    const osScope = await serviceOrderScope(req.user);
    if (osScope) where.AND = [osScope];
    if (status) {
      const statusVal = String(status);
      if (statusVal.includes(",")) {
        where.status = { in: statusVal.split(",").map((s) => s.trim()) };
      } else {
        where.status = statusVal;
      }
    }
    if (clientId) where.clientId = String(clientId);
    // Filtra pela categoria "leve" do produto associado (ex.: "Mosquiteiras"),
    // útil quando há muitas OS de categorias diferentes em simultâneo.
    if (category) where.product = { category: String(category) };
    if (search) {
      where.OR = [
        { externalId: { contains: String(search), mode: "insensitive" } },
        { client: { name: { contains: String(search), mode: "insensitive" } } },
        // Número de cliente (ex.: código Goldylocks do cliente), para
        // permitir encontrar rapidamente todas as OS de um cliente mesmo
        // sem saber/escrever o nome completo.
        { client: { externalId: { contains: String(search), mode: "insensitive" } } },
        { product: { name: { contains: String(search), mode: "insensitive" } } },
      ];
    }
    if (stageId || supplierId) {
      where.currentStageInstance = {
        ...(stageId ? { stageId: String(stageId) } : {}),
        ...(supplierId ? { supplierId: String(supplierId) } : {}),
      };
    }

    const orders = await prisma.serviceOrder.findMany({ where, include: LIST_INCLUDE });
    const now = new Date();
    let items = orders.map((o) => serializeListItem(o, now));

    if (priority) {
      items = items.filter((i) => i.priority === String(priority));
    }

    items.sort((a, b) =>
      comparePriority(
        { priority: a.priority, deadlineAt: a.deadlineAt },
        { priority: b.priority, deadlineAt: b.deadlineAt }
      )
    );

    res.json(items);
  })
);

// Prazo estimado para um produto — média de dias entre lançamento e conclusão
// das últimas OS concluídas do mesmo produto (pedido do utilizador de
// 2026-11-08: popup de validação do prazo ao importar uma nova OS).
// IMPORTANTE: esta rota tem de ficar ANTES de "/:id" para o Express não a
// capturar como se "estimated-deadline" fosse um id de OS.
// Devolve: { productionDays, avgDays, sampleSize, estimatedDeadline }
serviceOrdersRouter.get(
  "/estimated-deadline",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const productId = typeof req.query.productId === "string" ? req.query.productId : null;
    if (!productId) return res.status(400).json({ error: "Falta productId." });

    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) return res.status(404).json({ error: "Produto não encontrado." });

    // Últimas 30 OS concluídas do mesmo produto com datas de criação e conclusão
    const completed = await prisma.serviceOrder.findMany({
      where: { productId, status: "CONCLUIDA", completedAt: { not: null } },
      select: { createdAt: true, completedAt: true },
      orderBy: { completedAt: "desc" },
      take: 30,
    });

    let avgDays: number | null = null;
    if (completed.length > 0) {
      const totalDays = completed.reduce((sum, o) => {
        const diffMs = (o.completedAt as Date).getTime() - o.createdAt.getTime();
        return sum + diffMs / 86_400_000;
      }, 0);
      avgDays = Math.round(totalDays / completed.length);
    }

    const daysToUse = avgDays ?? product.productionDays;
    let estimatedDeadline: string | null = null;
    if (daysToUse > 0) {
      const d = new Date();
      d.setDate(d.getDate() + daysToUse);
      estimatedDeadline = d.toISOString().slice(0, 10);
    }

    res.json({ productionDays: product.productionDays, avgDays, sampleSize: completed.length, estimatedDeadline });
  })
);

serviceOrdersRouter.get(
  "/:id",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const order = await prisma.serviceOrder.findUnique({
      where: { id: req.params.id },
      include: {
        ...LIST_INCLUDE,
        stageInstances: {
          orderBy: { order: "asc" },
          include: { stage: true, supplier: true, changedBy: { select: { id: true, name: true } } },
        },
        interruptions: { orderBy: { startedAt: "desc" }, include: { user: { select: { id: true, name: true } } } },
        observations: {
          orderBy: { createdAt: "desc" },
          include: { user: { select: { id: true, name: true } }, stageInstance: { include: { stage: true } } },
        },
      },
    });
    if (!order) return res.status(404).json({ error: "Ordem de Serviço não encontrada." });

    const now = new Date();
    res.json({
      ...serializeListItem(order, now),
      createdAt: order.createdAt,
      startedAt: order.startedAt,
      completedAt: order.completedAt,
      specifications: order.specifications,
      stageInstances: order.stageInstances.map((si) => ({
        ...si,
        residenceMinutes: getStageResidenceMinutes(si, now),
      })),
      interruptions: order.interruptions,
      observations: order.observations,
    });
  })
);

serviceOrdersRouter.get(
  "/:id/history",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    res.json(await getServiceOrderHistory(req.params.id));
  })
);

// ---------------------------------------------------------------------------
// Ficha de Produção (PDF por OS) — documento pronto a imprimir e a
// acompanhar a peça física, com código de barras, características do
// produto e checklist de etapas (com as observações de cada etapa, para
// que uma nota registada numa etapa continue visível nas seguintes).
// ---------------------------------------------------------------------------
serviceOrdersRouter.get(
  "/:id/pdf",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const order = await prisma.serviceOrder.findUnique({
      where: { id: req.params.id },
      include: {
        client: true,
        product: true,
        stageInstances: {
          orderBy: { order: "asc" },
          include: {
            stage: true,
            supplier: true,
            observations: {
              orderBy: { createdAt: "asc" },
              include: { user: { select: { id: true, name: true } } },
            },
          },
        },
        observations: {
          where: { stageInstanceId: null },
          orderBy: { createdAt: "asc" },
          include: { user: { select: { id: true, name: true } } },
        },
      },
    });
    if (!order) return res.status(404).json({ error: "Ordem de Serviço não encontrada." });

    const now = new Date();
    const priority = computePriority(order.deadlineAt, order.status, now);

    const data: TravelerData = {
      externalId: order.externalId,
      clienteName: order.client.name,
      produtoName: order.product.name,
      status: order.status,
      createdAt: order.createdAt.toISOString(),
      startedAt: order.startedAt ? order.startedAt.toISOString() : null,
      deadlineAt: order.deadlineAt ? order.deadlineAt.toISOString() : null,
      priorityNivel: priority,
      priorityLabel: priority ? PRIORITY_LABELS[priority] : null,
      specifications: order.specifications,
      stages: order.stageInstances.map((si) => ({
        stageName: si.stage.name,
        status: si.status,
        supplierName: si.supplier?.name ?? null,
        observations: si.observations.map((o) => ({
          text: o.text,
          userName: o.user.name,
          createdAt: o.createdAt.toISOString(),
        })),
      })),
      generalObservations: order.observations.map((o) => ({
        text: o.text,
        userName: o.user.name,
        createdAt: o.createdAt.toISOString(),
      })),
    };

    // Layout novo da ficha (2026-10-30), em teste: só para quem tem "fichaNova".
    if (await canUseFeature("fichaNova", req.user)) await streamServiceOrderTravelerPdfV2(res, data);
    else await streamServiceOrderTravelerPdf(res, data);
  })
);

// ---------------------------------------------------------------------------
// Etiquetas para colar no produto — por agora disponíveis apenas para as
// categorias "Painéis" (pedido do utilizador de 2026-08-20) e "Mosquiteiras"
// (pedido do utilizador de 2026-09-02: "cria etiqueta para mosquiteira" —
// só a Etiqueta de Mosquiteira está disponível para esta categoria, ver
// rota /label-mosquiteira abaixo; alargar a mais categorias no futuro é
// apenas acrescentar aqui).
// ---------------------------------------------------------------------------
const LABEL_CATEGORIES = ["Painéis", "Mosquiteiras", "Chapa Quinada"];

async function loadLabelOrderData(orderId: string): Promise<LabelOrderData | { error: string; status: number }> {
  const order = await prisma.serviceOrder.findUnique({
    where: { id: orderId },
    include: { client: true, product: true },
  });
  if (!order) return { error: "Ordem de Serviço não encontrada.", status: 404 };
  if (!order.product.category || !LABEL_CATEGORIES.includes(order.product.category)) {
    return {
      error: `As etiquetas estão disponíveis apenas para as categorias: ${LABEL_CATEGORIES.join(", ")}.`,
      status: 400,
    };
  }
  return {
    externalId: order.externalId,
    clienteName: order.client.name,
    clienteExternalId: order.client.externalId,
    productExternalId: order.product.externalId ?? "—",
    productName: order.product.name,
    category: order.product.category,
    createdAt: order.createdAt.toISOString(),
    deadlineAt: order.deadlineAt ? order.deadlineAt.toISOString() : null,
    specifications: order.specifications,
    orderUrl: `${PUBLIC_APP_URL}/service-orders/${order.id}`,
  };
}

serviceOrdersRouter.get(
  "/:id/label-barcode",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const data = await loadLabelOrderData(req.params.id);
    if ("error" in data) return res.status(data.status).json({ error: data.error });
    await streamBarcodeLabelPdf(res, data);
  })
);

serviceOrdersRouter.get(
  "/:id/label-product",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const data = await loadLabelOrderData(req.params.id);
    if ("error" in data) return res.status(data.status).json({ error: data.error });
    // Nova etiqueta dos painéis (2026-10-21): em teste só para o administrador.
    if (data.category === "Painéis" && (await canUseFeature("etiquetaPainel", req.user))) {
      await streamPanelLabelPdfV2(res, data);
      return;
    }
    await streamProductLabelPdf(res, data);
  })
);

serviceOrdersRouter.get(
  "/:id/label-mosquiteira",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const data = await loadLabelOrderData(req.params.id);
    if ("error" in data) return res.status(data.status).json({ error: data.error });
    await streamMosquiteiraLabelPdf(res, data);
  })
);

// Etiqueta de Chapa Quinada — N lotes em PDF com uma página por lote.
// Query params: totalLotes (inteiro >= 1, obrigatório).
serviceOrdersRouter.get(
  "/:id/label-chapas",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const data = await loadLabelOrderData(req.params.id);
    if ("error" in data) return res.status(data.status).json({ error: data.error });

    const totalLotes = parseInt(String(req.query.totalLotes ?? ""), 10);
    if (isNaN(totalLotes) || totalLotes < 1) {
      return res.status(400).json({ error: "Parâmetro totalLotes inválido (deve ser >= 1)." });
    }

    // Extrair info do único artigo desta OS
    const lots = parseChapasLots(data.specifications);
    const lot = lots[0] ?? {
      index: 0, total: 1,
      referencia: data.productExternalId,
      nome: "",
      acabamento: "—",
      vRef: "—",
    };
    if (!lot.referencia) lot.referencia = data.productExternalId;

    await streamChapasLabelPdf(res, data, lot, totalLotes);
  })
);

// ---------------------------------------------------------------------------
// Importação a partir do Goldylocks
// ---------------------------------------------------------------------------
serviceOrdersRouter.post(
  "/import",
  denyPortfolioUsers,
  requirePermission("serviceOrders:changeStatus"),
  asyncHandler(async (req, res) => {
    const result = await importPendingServiceOrders(req.user?.id);
    res.json(result);
  })
);

// Importação a partir de um PDF de "Ordem Serviço" exportado do Goldylocks
// (alternativa/complemento à importação pela API, útil enquanto essa
// integração não estiver totalmente validada). O corpo do pedido é o
// ficheiro PDF em bruto (Content-Type: application/pdf), não JSON.
serviceOrdersRouter.post(
  "/import-pdf",
  denyPortfolioUsers,
  requirePermission("serviceOrders:changeStatus"),
  express.raw({ type: ["application/pdf", "application/octet-stream"], limit: "15mb" }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(400).json({ error: "Nenhum ficheiro PDF recebido." });
    }
    // Leitura melhorada das medidas (2026-10-29) — em teste só para quem tem
    // acesso a "medidasOS" (o administrador, até ele aprovar).
    const medidas = await canUseFeature("medidasOS", req.user ? { id: req.user.id, role: req.user.role } : null);
    const goldOrder = await parseOrdemServicoPdf(req.body, { medidas });
    let result = await importSingleGoldylocksOrder(goldOrder, req.user?.id);

    // OS já importada: com a leitura nova, voltar a carregar o PDF atualiza as
    // Características do Produto (é assim que as OS antigas ficam com medidas).
    if (medidas && result.status === "skipped" && goldOrder.notes) {
      const existing = await prisma.serviceOrder.findUnique({
        where: { externalId: goldOrder.externalId },
        select: { id: true, specifications: true },
      });
      if (existing && (existing.specifications ?? "").trim() !== goldOrder.notes.trim()) {
        await prisma.serviceOrder.update({ where: { id: existing.id }, data: { specifications: goldOrder.notes } });
        await logHistoryEvent({
          serviceOrderId: existing.id,
          type: "OUTRA_ALTERACAO",
          description: "Características do Produto atualizadas a partir do PDF da Ordem Serviço (medidas lidas de novo).",
          userId: req.user?.id,
        });
        result = { status: "skipped", externalId: goldOrder.externalId, reason: "Já existia — medidas atualizadas a partir do PDF." };
      }
    }

    // Guarda o próprio PDF da Ordem Serviço dentro da OS (separador Anexos e
    // botão "Ordem Serviço (PDF)") — pedido do utilizador de 2026-10-21:
    // "quero que a nossa ordem em PDF fique guardada dentro da ordem". Também
    // quando a OS já existia (importar de novo junta-lhe o PDF, se ainda não
    // o tiver). Uma falha aqui não estraga a importação.
    try {
      const order = await prisma.serviceOrder.findUnique({
        where: { externalId: goldOrder.externalId },
        select: { id: true },
      });
      if (order) {
        const filename = `Ordem Serviço ${goldOrder.externalId.replace("/", "-")}.pdf`;
        const exists = await prisma.attachment.findFirst({
          where: { serviceOrderId: order.id, filename, observationId: null },
          select: { id: true },
        });
        if (!exists) {
          await prisma.attachment.create({
            data: {
              serviceOrderId: order.id,
              filename,
              mimeType: "application/pdf",
              size: req.body.length,
              data: req.body,
              uploadedById: req.user?.id,
            },
          });
          await logHistoryEvent({
            serviceOrderId: order.id,
            type: "OUTRA_ALTERACAO",
            description: `PDF da Ordem Serviço guardado nos anexos: "${filename}".`,
            userId: req.user?.id,
          });
        }
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error("[import-pdf] não foi possível guardar o PDF na OS:", (err as Error).message);
    }
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// Estados
// ---------------------------------------------------------------------------
serviceOrdersRouter.post(
  "/:id/start",
  requirePermission("serviceOrders:changeStatus"),
  asyncHandler(async (req, res) => {
    const order = await startProduction(req.params.id, req.user?.id);
    await enterFirstStage(req.params.id, req.user?.id);
    // Aviso opcional (desligado por omissão) de produção iniciada.
    notifyOrderEventLater(req.params.id, "started", req.user?.id);
    res.json(order);
  })
);

const cancelSchema = z.object({ reason: z.string().min(1) });
serviceOrdersRouter.post(
  "/:id/cancel",
  requirePermission("serviceOrders:changeStatus"),
  asyncHandler(async (req, res) => {
    const { reason } = cancelSchema.parse(req.body);
    await cancelServiceOrder(req.params.id, reason, req.user?.id);
    res.status(204).send();
  })
);

// Eliminação definitiva de uma Ordem de Serviço (distinta de "Cancelar", que
// apenas muda o estado e mantém o registo) — reservada à Administração, para
// remover encomendas lançadas por engano. Apaga também todos os registos
// associados (etapas, interrupções, observações, histórico).
serviceOrdersRouter.delete(
  "/:id",
  requirePermission("serviceOrders:delete"),
  asyncHandler(async (req, res) => {
    const deleted = await deleteServiceOrder(req.params.id);
    if (!deleted) return res.status(404).json({ error: "Ordem de Serviço não encontrada." });
    res.status(204).send();
  })
);

// ---------------------------------------------------------------------------
// Fluxo de etapas (alterações pontuais)
// ---------------------------------------------------------------------------
serviceOrdersRouter.post(
  "/:id/stage-flow/advance",
  requirePermission("serviceOrders:changeStatus"),
  asyncHandler(async (req, res) => {
    const result = await advanceStage(req.params.id, req.user?.id);
    // Aviso por Telegram quando a OS fica concluída (saída da última etapa).
    if (result.completed) notifyOrderEventLater(req.params.id, "completed", req.user?.id);
    res.json(result);
  })
);

const stageIdSchema = z.object({ stageId: z.string().min(1) });
serviceOrdersRouter.post(
  "/:id/stage-flow/return",
  requirePermission("serviceOrders:changeFlow"),
  asyncHandler(async (req, res) => {
    const { stageId } = stageIdSchema.parse(req.body);
    await returnToStage(req.params.id, stageId, req.user?.id);
    res.status(204).send();
  })
);

serviceOrdersRouter.post(
  "/:id/stage-flow/insert",
  requirePermission("serviceOrders:changeFlow"),
  asyncHandler(async (req, res) => {
    const { stageId } = stageIdSchema.parse(req.body);
    res.json(await insertStage(req.params.id, stageId, req.user?.id));
  })
);

const stageInstanceIdSchema = z.object({ stageInstanceId: z.string().min(1) });
serviceOrdersRouter.post(
  "/:id/stage-flow/skip",
  requirePermission("serviceOrders:changeFlow"),
  asyncHandler(async (req, res) => {
    const { stageInstanceId } = stageInstanceIdSchema.parse(req.body);
    await skipStage(req.params.id, stageInstanceId, req.user?.id);
    res.status(204).send();
  })
);

serviceOrdersRouter.post(
  "/:id/stage-flow/revert-to-default",
  requirePermission("serviceOrders:changeFlow"),
  asyncHandler(async (req, res) => {
    const { stageId } = stageIdSchema.parse(req.body);
    await revertToDefaultLine(req.params.id, stageId, req.user?.id);
    res.status(204).send();
  })
);

// Alterar manualmente a data-limite de uma OS. Por predefinição a
// data-limite é calculada automaticamente na importação (entrada + prazo
// de produção do produto), mas por vezes o cliente pede um prazo mais
// curto (ou mais longo) do que o padrão do produto — este endpoint permite
// a um Administrador/Supervisor substituir esse valor caso a caso.
// A justificação é obrigatória: uma alteração manual à data-limite sai do
// prazo padrão do produto/fornecedor, por isso fica sempre registada no
// histórico da OS o motivo dessa exceção (ex.: "cliente pediu adiamento").
const setDeadlineSchema = z.object({
  deadlineAt: z.string().min(1).nullable(),
  reason: z.string().trim().min(1, "É obrigatório justificar a alteração da data-limite."),
});
serviceOrdersRouter.put(
  "/:id/deadline",
  requirePermission("serviceOrders:changeFlow"),
  asyncHandler(async (req, res) => {
    const { deadlineAt, reason } = setDeadlineSchema.parse(req.body);
    const order = await prisma.serviceOrder.findUnique({ where: { id: req.params.id } });
    if (!order) return res.status(404).json({ error: "Ordem de Serviço não encontrada." });
    const newDeadline = deadlineAt ? new Date(deadlineAt) : null;
    const updated = await prisma.serviceOrder.update({
      where: { id: req.params.id },
      data: { deadlineAt: newDeadline },
    });
    await logHistoryEvent({
      serviceOrderId: req.params.id,
      type: "OUTRA_ALTERACAO",
      description: newDeadline
        ? `Data-limite alterada manualmente para ${newDeadline.toLocaleString("pt-PT")} (prazo padrão do produto substituído). Motivo: ${reason}`
        : `Data-limite removida manualmente. Motivo: ${reason}`,
      userId: req.user?.id,
    });
    res.json(updated);
  })
);

// Atribuir/alterar o fornecedor de uma etapa concreta desta OS (ex.: ao
// entrar em "Lacagem", escolher a qual fornecedor/lacador a peça é
// enviada). Independente do fornecedor predefinido na linha de produção do
// produto — permite decidir caso a caso.
const assignSupplierSchema = z.object({ supplierId: z.string().min(1).nullable() });
serviceOrdersRouter.put(
  "/:id/stage-instances/:stageInstanceId/supplier",
  requirePermission("serviceOrders:changeFlow"),
  asyncHandler(async (req, res) => {
    const { supplierId } = assignSupplierSchema.parse(req.body);
    const stageInstance = await prisma.serviceOrderStageInstance.findFirst({
      where: { id: req.params.stageInstanceId, serviceOrderId: req.params.id },
      include: { stage: true },
    });
    if (!stageInstance) {
      return res.status(404).json({ error: "Etapa não encontrada nesta Ordem de Serviço." });
    }
    const updated = await prisma.serviceOrderStageInstance.update({
      where: { id: stageInstance.id },
      data: { supplierId },
      include: { stage: true, supplier: true },
    });
    await logHistoryEvent({
      serviceOrderId: req.params.id,
      type: "OUTRA_ALTERACAO",
      description: updated.supplier
        ? `Fornecedor da etapa "${updated.stage.name}" definido para "${updated.supplier.name}".`
        : `Fornecedor da etapa "${updated.stage.name}" removido.`,
      userId: req.user?.id,
    });
    res.json(updated);
  })
);

// ---------------------------------------------------------------------------
// Interrupções
// ---------------------------------------------------------------------------
const startInterruptionSchema = z.object({
  reason: z.nativeEnum(InterruptionReason),
  otherDescription: z.string().optional(),
});
serviceOrdersRouter.post(
  "/:id/interruptions",
  requirePermission("interruptions:write"),
  asyncHandler(async (req, res) => {
    const body = startInterruptionSchema.parse(req.body);
    const interruption = await startInterruption({
      serviceOrderId: req.params.id,
      reason: body.reason,
      otherDescription: body.otherDescription,
      userId: req.user!.id,
    });
    res.status(201).json(interruption);
  })
);

serviceOrdersRouter.post(
  "/:id/interruptions/:interruptionId/end",
  requirePermission("interruptions:write"),
  asyncHandler(async (req, res) => {
    const interruption = await endInterruption(req.params.interruptionId, req.user!.id);
    res.json(interruption);
  })
);

// ---------------------------------------------------------------------------
// Observações
// ---------------------------------------------------------------------------
const observationSchema = z.object({
  text: z.string().min(1),
  // Etapa a que a observação diz respeito (opcional — omitir para uma
  // observação geral, não associada a nenhuma etapa em particular).
  stageInstanceId: z.string().optional().nullable(),
});
serviceOrdersRouter.post(
  "/:id/observations",
  requirePermission("observations:write"),
  asyncHandler(async (req, res) => {
    const { text, stageInstanceId } = observationSchema.parse(req.body);

    if (stageInstanceId) {
      const belongsToOrder = await prisma.serviceOrderStageInstance.findFirst({
        where: { id: stageInstanceId, serviceOrderId: req.params.id },
        select: { id: true },
      });
      if (!belongsToOrder) {
        return res.status(400).json({ error: "A etapa indicada não pertence a esta Ordem de Serviço." });
      }
    }

    const observation = await prisma.observation.create({
      data: { serviceOrderId: req.params.id, text, userId: req.user!.id, stageInstanceId: stageInstanceId || null },
      include: { user: { select: { id: true, name: true } }, stageInstance: { include: { stage: true } } },
    });
    await logHistoryEvent({
      serviceOrderId: req.params.id,
      type: "OBSERVACAO_REGISTADA",
      description: stageInstanceId
        ? `Nova observação registada na etapa "${observation.stageInstance?.stage.name}".`
        : "Nova observação registada.",
      userId: req.user!.id,
      metadata: { observationId: observation.id },
    });
    res.status(201).json(observation);
  })
);

serviceOrdersRouter.put(
  "/:id/observations/:observationId",
  requirePermission("observations:write"),
  asyncHandler(async (req, res) => {
    const { text } = observationSchema.parse(req.body);
    const observation = await prisma.observation.update({
      where: { id: req.params.observationId },
      data: { text, editedAt: new Date() },
    });
    res.json(observation);
  })
);

// ---------------------------------------------------------------------------
// Anexos — desenhos técnicos e outros ficheiros gerais da OS quando
// observationId não é indicado; fotografias tiradas diretamente no
// telemóvel para documentar uma observação quando é. Ficheiro em bruto no
// corpo do pedido (tal como a importação de PDF acima), com o nome
// original passado como query param (o browser não o expõe de outra forma
// num upload em bruto, sem multipart).
// ---------------------------------------------------------------------------
const ATTACHMENT_ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/gif",
  "application/pdf",
];
const ATTACHMENT_SIZE_LIMIT = "20mb";

function serializeAttachment(a: {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  observationId: string | null;
  createdAt: Date;
  uploadedBy: { id: string; name: string } | null;
}) {
  return {
    id: a.id,
    filename: a.filename,
    mimeType: a.mimeType,
    size: a.size,
    observationId: a.observationId,
    createdAt: a.createdAt,
    uploadedBy: a.uploadedBy,
  };
}

serviceOrdersRouter.get(
  "/:id/attachments",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const attachments = await prisma.attachment.findMany({
      where: { serviceOrderId: req.params.id },
      orderBy: { createdAt: "desc" },
      include: { uploadedBy: { select: { id: true, name: true } } },
    });
    res.json(attachments.map(serializeAttachment));
  })
);

serviceOrdersRouter.post(
  "/:id/attachments",
  requirePermission("observations:write"),
  express.raw({ type: ATTACHMENT_ALLOWED_TYPES, limit: ATTACHMENT_SIZE_LIMIT }),
  asyncHandler(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res
        .status(400)
        .json({ error: "Nenhum ficheiro recebido, ou tipo de ficheiro não suportado (aceita-se imagens e PDF)." });
    }
    const order = await prisma.serviceOrder.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!order) return res.status(404).json({ error: "Ordem de Serviço não encontrada." });

    const filename = typeof req.query.filename === "string" && req.query.filename.trim() ? String(req.query.filename) : "ficheiro";
    const observationId = typeof req.query.observationId === "string" ? req.query.observationId : null;
    if (observationId) {
      const belongsToOrder = await prisma.observation.findFirst({
        where: { id: observationId, serviceOrderId: req.params.id },
        select: { id: true },
      });
      if (!belongsToOrder) {
        return res.status(400).json({ error: "A observação indicada não pertence a esta Ordem de Serviço." });
      }
    }

    const mimeType = req.headers["content-type"] ?? "application/octet-stream";
    const attachment = await prisma.attachment.create({
      data: {
        serviceOrderId: req.params.id,
        observationId,
        filename,
        mimeType,
        size: req.body.length,
        data: req.body,
        uploadedById: req.user?.id,
      },
      include: { uploadedBy: { select: { id: true, name: true } } },
    });

    await logHistoryEvent({
      serviceOrderId: req.params.id,
      type: "OUTRA_ALTERACAO",
      description: observationId
        ? `Fotografia anexada a uma observação: "${filename}".`
        : `Anexo adicionado à Ordem de Serviço: "${filename}".`,
      userId: req.user?.id,
    });

    res.status(201).json(serializeAttachment(attachment));
  })
);

serviceOrdersRouter.get(
  "/:id/attachments/:attachmentId",
  requirePermission("serviceOrders:read"),
  asyncHandler(async (req, res) => {
    const attachment = await prisma.attachment.findFirst({
      where: { id: req.params.attachmentId, serviceOrderId: req.params.id },
    });
    if (!attachment) return res.status(404).json({ error: "Anexo não encontrado." });
    res.setHeader("Content-Type", attachment.mimeType);
    // "inline" (não "attachment"): imagens e PDFs devem poder ser vistos
    // diretamente no browser (ex.: miniatura de uma foto de observação),
    // não forçados a download.
    res.setHeader("Content-Disposition", `inline; filename="${attachment.filename.replace(/"/g, "")}"`);
    res.send(Buffer.from(attachment.data));
  })
);

serviceOrdersRouter.delete(
  "/:id/attachments/:attachmentId",
  requirePermission("observations:write"),
  asyncHandler(async (req, res) => {
    const attachment = await prisma.attachment.findFirst({
      where: { id: req.params.attachmentId, serviceOrderId: req.params.id },
    });
    if (!attachment) return res.status(404).json({ error: "Anexo não encontrado." });
    await prisma.attachment.delete({ where: { id: attachment.id } });
    await logHistoryEvent({
      serviceOrderId: req.params.id,
      type: "OUTRA_ALTERACAO",
      description: `Anexo removido: "${attachment.filename}".`,
      userId: req.user?.id,
    });
    res.status(204).send();
  })
);

// ---------------------------------------------------------------------------
// Medidas de cada artigo, escritas à mão (pedido do utilizador de 2026-10-29).
// Ficam nas Características do Produto como "Dimensões: Larg. W x Alt. H", por
// isso saem nas etiquetas e no plano de corte. Em teste: "medidasOS".
// ---------------------------------------------------------------------------
serviceOrdersRouter.get(
  "/:id/measures",
  requirePermission("serviceOrders:read"),
  requireFeature("medidasOS"),
  asyncHandler(async (req, res) => {
    const so = await prisma.serviceOrder.findUnique({ where: { id: req.params.id }, select: { specifications: true } });
    if (!so) throw new Error("Ordem de Serviço não encontrada.");
    res.json(readSpecBlocks(so.specifications));
  })
);

const measuresSchema = z.object({
  items: z
    .array(
      z.object({
        index: z.number().int().min(0).max(500),
        width: z.coerce.number().positive().max(20000).nullable(),
        height: z.coerce.number().positive().max(20000).nullable(),
      })
    )
    .max(500),
});

serviceOrdersRouter.put(
  "/:id/measures",
  requirePermission("serviceOrders:changeStatus"),
  requireFeature("medidasOS"),
  asyncHandler(async (req, res) => {
    const { items } = measuresSchema.parse(req.body);
    const so = await prisma.serviceOrder.findUnique({ where: { id: req.params.id }, select: { id: true, specifications: true } });
    if (!so) throw new Error("Ordem de Serviço não encontrada.");
    const before = readSpecBlocks(so.specifications);
    const specifications = writeSpecMeasures(so.specifications, items);
    if (specifications !== (so.specifications ?? "")) {
      await prisma.serviceOrder.update({ where: { id: so.id }, data: { specifications } });
      const changed = items
        .filter((it) => {
          const b = before[it.index];
          return b && (b.width !== it.width || b.height !== it.height);
        })
        .map((it) => {
          const b = before[it.index];
          const label = b.title ? b.title.replace(/\s*—.*$/, "") : "Artigo";
          return it.width && it.height ? `${label}: ${it.width} x ${it.height}` : `${label}: sem medida`;
        });
      await logHistoryEvent({
        serviceOrderId: so.id,
        type: "OUTRA_ALTERACAO",
        description: `Medidas alteradas à mão (Larg. x Alt.) — ${changed.join("; ") || "sem alterações"}.`,
        userId: req.user?.id,
      });
    }
    res.json(readSpecBlocks(specifications));
  })
);

// ---------------------------------------------------------------------------
// Retomar uma OS suspensa (pedido do utilizador de 2026-10-29: "botão para
// tirar de suspenso"). Termina a interrupção em aberto (como o botão
// "Terminar" do separador Interrupções); se por algum motivo não houver
// nenhuma, volta só a pôr a OS em produção. Em teste: "retomarSuspensa".
// ---------------------------------------------------------------------------
serviceOrdersRouter.post(
  "/:id/resume",
  requirePermission("interruptions:write"),
  requireFeature("retomarSuspensa"),
  asyncHandler(async (req, res) => {
    const so = await prisma.serviceOrder.findUnique({ where: { id: req.params.id }, select: { id: true, status: true } });
    if (!so) throw new Error("Ordem de Serviço não encontrada.");
    if (so.status !== "SUSPENSA") throw new Error("Esta OS não está suspensa.");
    const open = await prisma.interruption.findFirst({
      where: { serviceOrderId: so.id, endedAt: null },
      orderBy: { startedAt: "desc" },
    });
    if (open) {
      await endInterruption(open.id, req.user!.id);
    } else {
      await prisma.serviceOrder.update({ where: { id: so.id }, data: { status: "EM_PRODUCAO", lastResumedAt: new Date() } });
      await logHistoryEvent({
        serviceOrderId: so.id,
        type: "FIM_INTERRUPCAO",
        description: "Produção retomada.",
        userId: req.user?.id,
      });
    }
    res.json({ ok: true });
  })
);
