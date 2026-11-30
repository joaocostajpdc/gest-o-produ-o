import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { streamLabelCatalogPdf, streamPowderLacagemLabelPdf } from "../services/labelPdfService";

export const labelsRouter = Router();
labelsRouter.use(requireAuth);

/**
 * GET /api/labels/catalog
 *
 * Descarrega o catálogo PDF completo de todos os tipos de etiqueta do sistema
 * (ETIQUETA 01 a 06), com ficha técnica e preview de cada um.
 */
labelsRouter.get("/catalog", async (_req, res) => {
  try {
    await streamLabelCatalogPdf(res);
  } catch (err) {
    if (!res.headersSent) {
      console.error("[labels/catalog] erro ao gerar catálogo:", err);
      res.status(500).json({ error: "Erro ao gerar catálogo de etiquetas." });
    }
  }
});

/**
 * GET /api/labels/powder-lacagem
 *
 * Gera uma etiqueta 102mm × 70mm para acompanhar o pó enviado à lacagem.
 *
 * Query params:
 *   codigoPo     — código interno do pó (obrigatório)
 *   referenciaPo — referência comercial do pó (obrigatório)
 *   lacagem      — nome da lacagem de destino (obrigatório)
 *   os           — número da OS (obrigatório)
 *   observations — observações opcionais (opcional)
 */
labelsRouter.get("/powder-lacagem", async (req, res) => {
  const { codigoPo, referenciaPo, lacagem, os, observations } = req.query as Record<string, string>;

  if (!codigoPo || !referenciaPo || !lacagem || !os) {
    res.status(400).json({ error: "Parâmetros obrigatórios: codigoPo, referenciaPo, lacagem, os." });
    return;
  }

  try {
    await streamPowderLacagemLabelPdf(res, { codigoPo, referenciaPo, lacagem, os, observations: observations || undefined });
  } catch (err) {
    if (!res.headersSent) {
      console.error("[labels/powder-lacagem] erro ao gerar etiqueta:", err);
      res.status(500).json({ error: "Erro ao gerar etiqueta de pó para lacagem." });
    }
  }
});
