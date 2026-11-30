import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { streamLabelCatalogPdf } from "../services/labelPdfService";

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
