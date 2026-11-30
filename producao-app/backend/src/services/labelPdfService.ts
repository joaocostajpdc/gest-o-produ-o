import PDFDocument from "pdfkit";
import bwipjs from "bwip-js";
import { Response } from "express";
import { LOGO_MARK_PNG_BASE64 } from "../assets/logoMark";

// ============================================================================
// Etiquetas para colar no produto físico (inicialmente apenas para a
// categoria "Painéis" — ver pedido do utilizador de 2026-08-20).
//
// São dois documentos separados, com propósitos distintos:
//
//  - Etiqueta de código de barras: pequena, para colar na peça, com um
//    código de barras (Code128) que identifica a Ordem de Serviço (ver
//    pedido do utilizador de 2026-09-01: trocar o QR por código de barras).
//    Ao contrário de um QR de URL, um código de barras não tem capacidade
//    de "abrir" nada sozinho ao ser fotografado — em vez disso, lê-se com o
//    botão "Ler Código" dentro da aplicação, que localiza e abre a OS
//    correspondente. O número da OS, produto e cliente também ficam
//    identificados em texto legível, para quem não tiver o telemóvel à mão.
//
//  - Etiqueta do produto: uma ficha mais detalhada com as características
//    da encomenda (modelo, dimensões, acabamento, enchimento, cliente,
//    datas), para acompanhar o produto sem necessidade de o escanear.
// ============================================================================

export interface LabelOrderData {
  externalId: string;
  clienteName: string;
  clienteExternalId?: string | null;
  productExternalId: string;
  productName: string;
  category?: string | null;
  createdAt: string;
  deadlineAt: string | null;
  specifications?: string | null;
  /** URL completo da página da OS na aplicação — o que o código QR abre ao ser lido. */
  orderUrl: string;
}

const COLORS = {
  ink: "#161b2c",
  muted: "#667085",
  border: "#e2e4e9",
  primary: "#1f3fe0",
  specBg: "#eef1ff",
};

const LOGO_PNG = Buffer.from(LOGO_MARK_PNG_BASE64, "base64");

function sanitizeFilename(value: string): string {
  return value.replace(/[^a-z0-9-_]+/gi, "-");
}

function formatDate(iso: string | null, withTime = false): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-PT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

async function generateQrCode(text: string): Promise<Buffer> {
  return bwipjs.toBuffer({ bcid: "qrcode", text, scale: 4 });
}

// Código de barras 1D (Code128) com o número da OS impresso por baixo das
// barras (includetext) — serve de apoio de leitura manual caso o código não
// seja lido pela câmara à primeira.
async function generateBarcode(text: string): Promise<Buffer> {
  return bwipjs.toBuffer({
    bcid: "code128",
    text,
    scale: 3,
    height: 10,
    includetext: true,
    textxalign: "center",
    textsize: 8,
  });
}

// ---------------------------------------------------------------------------
// Etiqueta de código de barras (pequena, tipo autocolante) — 90mm x 55mm.
// ---------------------------------------------------------------------------
const QR_LABEL_WIDTH = 90 * 2.83465; // mm -> pt
const QR_LABEL_HEIGHT = 55 * 2.83465;

/**
 * Desenha uma página da Etiqueta de Código de Barras — extraído para função
 * à parte porque, tal como as outras duas etiquetas, esta passou a sair uma
 * página por unidade física (e por artigo, quando a OS tem mais do que um) —
 * ver streamBarcodeLabelPdf.
 */
function renderBarcodeLabelPage(
  doc: PDFKit.PDFDocument,
  data: LabelOrderData,
  barcodePng: Buffer,
  medida: string | undefined,
  acabamento: string | undefined
) {
  // Todo o texto usa coordenadas (x, y) absolutas — em vez de deixar o
  // pdfkit "fluir" o cursor doc.y entre chamadas — porque esta é uma página
  // pequena e fixa (etiqueta): se o conteúdo acumulado ultrapassar a altura
  // da página, o pdfkit insere silenciosamente uma segunda página, o que
  // arruinaria uma etiqueta que tem de sair sempre numa única folha.
  const textX = 10;
  const textWidth = QR_LABEL_WIDTH - 20;
  let y = 8;

  doc
    .fontSize(7)
    .fillColor(COLORS.muted)
    .font("Helvetica-Bold")
    .text("ORDEM DE SERVIÇO", textX, y, { width: textWidth, height: 9, ellipsis: true });
  y += 10;

  doc
    .fontSize(16)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text(data.externalId, textX, y, { width: textWidth, height: 19, ellipsis: true });
  y += 21;

  // Sem nome do cliente — chegou a estar aqui (pedido anterior de
  // 2026-09-08 mal-entendido), mas o utilizador pediu para o remover por
  // completo depois de ver o preview anotado a vermelho ("apa o que ta a
  // vermelho").
  //
  // "PRODUTO" (código + descrição) — pequeno (pedido do utilizador de
  // 2026-09-08, com o preview anotado a verde: "verde mais pequeno").
  doc
    .fontSize(6)
    .fillColor(COLORS.muted)
    .font("Helvetica-Bold")
    .text("PRODUTO", textX, y, { width: textWidth, height: 7, ellipsis: true });
  y += 8;

  doc
    .fontSize(7)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text(`${data.productExternalId} — ${data.productName}`, textX, y, {
      width: textWidth,
      height: 9,
      ellipsis: true,
    });
  y += 10;

  // Medida e Acabamento — em destaque (pedido do utilizador de 2026-09-08,
  // com o preview anotado a roxo: "rojo poem maior"), lidos das
  // especificações deste artigo, tal como na Etiqueta do Produto. Uma única
  // linha compacta (não há espaço para duas linhas nesta etiqueta pequena,
  // 90x55mm); omitida por completo quando nenhum dos dois está presente.
  const details = [medida, acabamento].filter(Boolean).join("   ·   ");
  if (details) {
    doc
      .fontSize(11)
      .fillColor(COLORS.ink)
      .font("Helvetica-Bold")
      .text(details, textX, y, { width: textWidth, height: 14, ellipsis: true });
    y += 16;
  }

  // Código de barras — pequeno (pedido do utilizador de 2026-09-08, com o
  // preview anotado a verde: "verde mais pequeno"), com uma altura máxima
  // fixa em vez de esticar até ao fundo da etiqueta. Usa "fit" (escala
  // uniforme) em vez de "width"/"height" fixos, para nunca esticar as
  // barras de forma desigual e arriscar tornar o código ilegível. A
  // legenda "Ler o código com o botão..." foi removida (pedido anterior do
  // utilizador de 2026-09-08: "tirar a frase ler o codigo com botao").
  const MAX_BARCODE_HEIGHT = 34;
  const barcodeAreaHeight = Math.min(QR_LABEL_HEIGHT - y - 10, MAX_BARCODE_HEIGHT);
  doc.image(barcodePng, textX, y, { fit: [textWidth, barcodeAreaHeight], align: "center" });
}

export async function streamBarcodeLabelPdf(res: Response, data: LabelOrderData) {
  const barcodePng = await generateBarcode(data.externalId);

  // Uma etiqueta por unidade física, e uma por artigo quando a OS tem mais
  // do que um (mesmo comportamento já usado na Etiqueta do Produto e na
  // Etiqueta de Mosquiteira) — pedido do utilizador de 2026-09-08: "nesta
  // etiqueta é importante ter uma por unidade".
  const blocks = splitArticleBlocks(data.specifications);

  const doc = new PDFDocument({ margin: 10, autoFirstPage: false });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="etiqueta-barras-${sanitizeFilename(data.externalId)}.pdf"`
  );
  doc.pipe(res);

  blocks.forEach((block) => {
    const medida = block["medida"] ?? block["dimensões"] ?? block["dimensoes"];
    const acabamento = block["acabamento"];
    const count = unitCountFromSpecs(block);
    for (let u = 0; u < count; u++) {
      doc.addPage({ size: [QR_LABEL_WIDTH, QR_LABEL_HEIGHT] });
      renderBarcodeLabelPage(doc, data, barcodePng, medida, acabamento);
    }
  });

  doc.end();
}

// ---------------------------------------------------------------------------
// Etiqueta do produto (ficha detalhada, tipo tag) — 102mm x 164mm. Impressa
// numa Brother QL-1100 com rolo de papel contínuo Brother DK-22243 (102mm
// de largura, sem corte fixo de fábrica — ver pedido do utilizador de
// 2026-09-01, com foto do rolo: "102mmX30.48m" / "4"X100'"). A largura
// 102mm corresponde exactamente à largura do rolo (impressa no próprio
// rolo e confirmada pelo diálogo da Brother); a altura 164mm foi a medida
// de impressão confirmada pelo utilizador (depois de tentativas anteriores
// com 100x150mm, 4"x6" e 4"x14,5cm que não imprimiram corretamente).
//
// Segue o modelo de etiqueta já usado nas caixas físicas (logótipo, campos
// Modelo/Acabamento/Enchimento/Espessura/Vidro/Medida/Quant., código QR e
// data) — ver pedido do utilizador de 2026-08-21. Os valores dos campos são
// lidos do mesmo texto livre de "Características do Produto" já usado na
// Ficha de Produção e na página da OS (sem exigir novos campos estruturados
// na aplicação); os campos ausentes desse texto são omitidos.
//
// A altura da etiqueta era fixa (164mm), medida confirmada pelo utilizador
// (ver nota acima). Passou a ser calculada por página, à medida do
// conteúdo de cada artigo (ver productLabelPageHeight, mais abaixo) — o
// rolo DK-22243 é contínuo e sem corte fixo de fábrica, por isso uma
// etiqueta com menos campos não precisa da mesma altura que uma com mais, e
// a versão de altura fixa deixava sempre um espaço em branco por baixo dos
// códigos quando havia poucos campos (pedido do utilizador de 2026-09-02:
// "anula o espaço em branco"). A largura mantém-se sempre fixa em 102mm
// (largura do rolo).
//
// Duas referências distintas nos campos de texto, tal como pedido pelo
// utilizador em 2026-09-01 ("é importante nas etiquetas destinguir a n/
// ref, v/ ref. e ordem de serviço"):
//  - a encomenda do cliente a que este produto diz respeito (vem do texto
//    "Referente a:" importado do Goldylocks). Mostra-se sempre, com traço
//    quando não há informação, tal como no modelo físico. Sai sem rótulo
//    "N/Ref." à frente — só o texto da encomenda (pedido do utilizador de
//    2026-09-02: "apaga a N/ ref. deixado apenas a encomenda cliente").
//  - V/Ref.  — só aparece quando existir essa informação nas Características
//    do Produto (ao contrário da linha acima, omite-se por completo quando
//    não há valor, em vez de mostrar um traço).
// A terceira referência — Ordem de Serviço, o nosso próprio número — já não
// tem linha de texto própria (removida a pedido do utilizador de 2026-09-08:
// "ate podemos apagar a ordem se serviço pois o numero ja aparce por baixo
// do codigo de barras"): o código de barras já a mostra em texto legível por
// baixo das barras (ver generateBarcode, includetext), tal como já
// acontecia na Etiqueta de Mosquiteira (ver mais abaixo).
//
// O código que abre a OS na aplicação passou de QR para código de barras
// (Code128), tal como a Etiqueta de Código de Barras — ver pedido do
// utilizador de 2026-09-01: "tudo que esteja ligado ao programa de
// produção seja em código de barras". O segundo código (link para o
// site/redes da empresa) mantém-se QR, por não estar ligado à aplicação de
// gestão de produção. A legenda "Ler para abrir OS" por baixo do código de
// barras foi removida (pedido do utilizador de 2026-09-02).
//
// Uma Ordem de Serviço pode ter mais do que um artigo (ver
// goldylocksPdfParser.ts) — nesse caso o texto de especificações vem
// dividido em blocos "Artigo N — ..." e esta etiqueta sai com uma página
// por artigo (mesmo código de barras/QR e mesmo Nº de Ordem de Serviço em
// todas, só os campos do produto mudam) — a aplicação continua a ter uma
// única Ordem de Serviço (ver pedido do utilizador de 2026-09-02: "esta
// ordem de serviço tem dois artigos tem que ler os dois" / "como nas
// etiquetas uma para cada produto", e decisão confirmada: "uma OS só, mas
// com uma etiqueta por artigo").
// ---------------------------------------------------------------------------
const PRODUCT_LABEL_WIDTH = 102 * 2.83465; // 102mm -> pt (largura do rolo Brother DK-22243)
const PL_MARGIN = 16;

// Incrementos de layout partilhados entre renderProductLabelPage (que
// desenha a página) e productLabelPageHeight (que calcula a altura da
// página antes de a criar) — têm de ser exatamente os mesmos incrementos
// nos dois sítios, para a altura calculada nunca divergir do que é
// realmente desenhado (mesmo padrão já usado em serviceOrderPdfService.ts
// para specificationsContentHeight/drawSpecifications).
const PL_LOGO_SIZE = 42;
const PL_TITLE_LINE_HEIGHT = 17;
const PL_SUBTITLE_LINE_HEIGHT = 16;
const PL_PAGE_LABEL_HEIGHT = 13;
const PL_DIVIDER_GAP = 12;
const PL_FIELD_LINE_HEIGHT = 16;
const PL_CODES_TOP_GAP = 16;
const PL_QR_SIZE = 62;
const PL_CAPTION_GAP = 3;
const PL_CAPTION_HEIGHT = 9;

/**
 * Altura total da página da etiqueta do produto, calculada a partir do
 * número de campos e de ter ou não o indicador "Artigo X de Y" — cada
 * página/artigo pode assim sair com uma altura diferente, exatamente à
 * medida do seu conteúdo, sem sobrar espaço em branco por baixo dos
 * códigos.
 */
function productLabelPageHeight(fieldsCount: number, hasPageLabel: boolean): number {
  let y = PL_MARGIN + PL_LOGO_SIZE + 8;
  y += PL_TITLE_LINE_HEIGHT;
  y += PL_SUBTITLE_LINE_HEIGHT;
  if (hasPageLabel) y += PL_PAGE_LABEL_HEIGHT;
  y += PL_DIVIDER_GAP;
  y += fieldsCount * PL_FIELD_LINE_HEIGHT;
  const qrY = y + PL_CODES_TOP_GAP;
  const contentBottom = qrY + PL_QR_SIZE + PL_CAPTION_GAP + PL_CAPTION_HEIGHT;
  return contentBottom + PL_MARGIN;
}

/** Lê linhas "Rótulo: valor" do texto livre de especificações. */
function parseSpecLines(specifications?: string | null): Record<string, string> {
  const map: Record<string, string> = {};
  if (!specifications) return map;
  for (const rawLine of specifications.split("\n")) {
    const match = rawLine.match(/^([^:]+):\s*(.+)$/);
    if (!match) continue;
    const key = match[1].trim().toLowerCase();
    const value = match[2].trim().replace(/,\s*$/, "");
    if (value) map[key] = value;
  }
  return map;
}

/**
 * Divide o texto de especificações num bloco por artigo, quando a Ordem de
 * Serviço tiver mais do que um (goldylocksPdfParser.ts identifica cada um
 * com um título "Artigo N — ..."). Quando não há esses títulos (o caso
 * normal, um só artigo), devolve o texto completo como um único bloco —
 * comportamento idêntico ao de antes de existir esta divisão.
 */
function splitArticleBlocks(specifications?: string | null): Record<string, string>[] {
  if (!specifications) return [{}];
  const headerRe = /^Artigo \d+\s*—.*$/gm;
  const headers = [...specifications.matchAll(headerRe)];
  if (headers.length === 0) return [parseSpecLines(specifications)];

  const blocks: Record<string, string>[] = [];
  for (let i = 0; i < headers.length; i++) {
    const start = headers[i].index! + headers[i][0].length;
    const end = i + 1 < headers.length ? headers[i + 1].index! : specifications.length;
    blocks.push(parseSpecLines(specifications.slice(start, end)));
  }
  return blocks;
}

/**
 * "Referente a:" (a encomenda do cliente) é impressa uma só vez no
 * documento do Goldylocks e aplica-se a toda a Ordem de Serviço, mesmo
 * quando há vários artigos — por isso é lida do texto completo (nunca de um
 * bloco de artigo em particular) e usada como N/Ref em todas as páginas.
 */
function extractSharedReferencia(specifications?: string | null): string | undefined {
  if (!specifications) return undefined;
  const match = specifications.match(/^Referente a:\s*(.+)$/m);
  return match?.[1]?.trim().replace(/,\s*$/, "") || undefined;
}

/**
 * Quantas etiquetas (unidades físicas) uma linha de artigo representa, a
 * partir do seu campo "Quant." (ex.: "3,00 uni" -> 3). Sem esse campo, ou se
 * não for um número válido, assume-se 1.
 *
 * Partilhada pela Etiqueta do Produto (Painéis) e pela Etiqueta de
 * Mosquiteira — nasceu só para a mosquiteira (pedido do utilizador de
 * 2026-09-02: "1 para cada unidade") e foi promovida a função genérica em
 * 2026-09-08, quando o mesmo comportamento foi pedido para os Painéis (OS
 * 2026/998, Artigo 2 — DCPL000 Painel Liso, Quant.: 3,00 uni: "é importante
 * que onde tem 3 unidades saem 3 etiquetas").
 */
function unitCountFromSpecs(specs: Record<string, string>): number {
  const raw = specs["quant."] ?? specs["quant"] ?? specs["quantidade"];
  if (!raw) return 1;
  const match = raw.match(/(\d+)/);
  const n = match ? parseInt(match[1], 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function buildProductLabelFieldsForBlock(
  specs: Record<string, string>,
  referencia: string | undefined,
  externalId: string
): { label: string | null; value: string }[] {
  const fields: { label: string | null; value: string }[] = [];
  const push = (label: string, ...keys: string[]) => {
    const value = keys.map((k) => specs[k]).find((v) => !!v);
    if (value) fields.push({ label, value });
  };
  push("Modelo", "modelo");
  push("Acabamento", "acabamento");
  push("Enchimento", "enchimento");
  push("Espessura", "espessura");
  push("Vidro", "vidro");
  push("Medida", "medida", "dimensões", "dimensoes");

  // Sempre "1" — cada unidade física tem a sua própria etiqueta, tal como já
  // acontecia na Etiqueta de Mosquiteira (ver unitCountFromSpecs e o pedido
  // do utilizador de 2026-09-08 com a OS 2026/998, Artigo 2, Quant.: 3,00
  // uni -> 3 páginas). Omite-se o campo quando não há Quant. nas
  // especificações, tal como antes.
  if (specs["quant."] ?? specs["quant"] ?? specs["quantidade"]) {
    fields.push({ label: "Quant.", value: "1" });
  }

  // A encomenda do cliente a que este produto diz respeito — vem do texto
  // "Referente a:" importado do Goldylocks (ver goldylocksPdfParser.ts).
  // Mostra-se sempre, com traço quando não há informação, tal como no
  // modelo físico (pedido do utilizador de 2026-09-01: "n/ ref, é a
  // encomenda do clinete"). Sai sem rótulo "N/Ref." à frente — só o valor
  // (pedido do utilizador de 2026-09-02: "apaga a N/ ref. deixado apenas a
  // encomenda cliente"). É partilhada por toda a OS (ver
  // extractSharedReferencia), com o mapa deste bloco como reserva para
  // especificações escritas manualmente com uma destas chaves.
  const nRef =
    referencia ??
    specs["referente a"] ??
    specs["n/ref"] ??
    specs["n/ref."] ??
    specs["nossa ref"] ??
    specs["nossa referência"];
  fields.push({ label: null, value: nRef ?? "----------" });

  // V/Ref. (Vossa Referência) — campo distinto do N/Ref acima, só aparece
  // quando existir essa informação nas Características do Produto; omite-se
  // por completo quando não há valor, em vez de mostrar um traço (pedido do
  // utilizador de 2026-09-01: "v ref, apenas utilizas quando tiver inf. na
  // ordem de serviço"). Ao contrário do N/Ref, é lida deste bloco (por
  // artigo), porque a "v/ ref." do Goldylocks pode ser diferente em cada
  // linha da mesma OS (ver pedido do utilizador de 2026-09-02, com a OS
  // 2026/430 real).
  push("V/Ref.", "v/ref", "v/ref.", "vossa ref", "vossa referência");

  // Sem linha de texto "Ordem de Serviço" — removida a pedido do utilizador
  // de 2026-09-08 (ver nota no cabeçalho do ficheiro): o código de barras,
  // desenhado logo a seguir a estes campos, já mostra o número da OS em
  // texto legível por baixo das barras. externalId deixou de ser usado
  // aqui, mas mantém-se como parâmetro da função para não obrigar a mudar
  // a chamada em streamProductLabelPdf.
  return fields;
}

// Link para a presença online da Minho Ferragens — o segundo código QR da
// etiqueta, tal como no modelo físico já usado (pedido do utilizador de
// 2026-08-21: "quero que saia o QR para o gestão e um QR para o que já
// estava"). Usa-se o link "limpo", sem os parâmetros de rastreio (utm_*,
// fbclid) que vinham anexados ao link partilhado — esses parâmetros são
// específicos de um clique/partilha (rede social) e não fazem sentido
// impressos permanentemente numa etiqueta.
const SITE_QR_URL = "https://linktr.ee/jpdcmynhoferragens";

/**
 * Desenha uma página da etiqueta do produto (logótipo, campos, código de
 * barras + QR) no documento já criado. Extraído para função à parte porque,
 * quando a Ordem de Serviço tem vários artigos, o mesmo desenho repete-se
 * uma vez por página (ver cabeçalho acima) — evita duplicar ~80 linhas de
 * layout por página.
 */
function renderProductLabelPage(
  doc: PDFKit.PDFDocument,
  fields: { label: string | null; value: string }[],
  barcodePng: Buffer,
  siteQrPng: Buffer,
  createdAt: string,
  pageLabel: string | null
) {
  const width = PRODUCT_LABEL_WIDTH - PL_MARGIN * 2;

  // Todo o texto usa coordenadas (x, y) absolutas em vez do cursor "fluido"
  // do pdfkit — mesma razão da etiqueta QR acima: o número de campos aqui é
  // sempre limitado (no máximo 9: Modelo/Acabamento/Enchimento/Espessura/
  // Vidro/Medida/Quant./N.Ref./V.Ref.), o que torna seguro calcular a
  // posição de cada linha à partida, sem risco de o pdfkit inserir uma
  // página extra.
  const logoSize = PL_LOGO_SIZE;
  const logoX = PL_MARGIN + (width - logoSize) / 2;
  doc.image(LOGO_PNG, logoX, PL_MARGIN, { width: logoSize, height: logoSize });

  let y = PL_MARGIN + logoSize + 8;
  doc
    .fontSize(13)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text("MINHO FERRAGENS", PL_MARGIN, y, { width, align: "center" });
  y += PL_TITLE_LINE_HEIGHT;
  doc
    .fontSize(8)
    .fillColor(COLORS.muted)
    .font("Helvetica-Oblique")
    .text("JPDC - MYNHOFERRAGENS, LDA", PL_MARGIN, y, { width, align: "center" });
  y += PL_SUBTITLE_LINE_HEIGHT;

  // Indicador "Artigo X de Y" — só aparece quando a OS tem mais do que um
  // artigo (pageLabel vem null no caso normal de um único artigo, mantendo a
  // etiqueta idêntica à de antes desta funcionalidade).
  if (pageLabel) {
    doc
      .fontSize(8)
      .fillColor(COLORS.primary)
      .font("Helvetica-Bold")
      .text(pageLabel, PL_MARGIN, y, { width, align: "center" });
    y += PL_PAGE_LABEL_HEIGHT;
  }

  doc
    .moveTo(PL_MARGIN, y)
    .lineTo(PRODUCT_LABEL_WIDTH - PL_MARGIN, y)
    .strokeColor(COLORS.border)
    .lineWidth(1)
    .stroke();
  y += PL_DIVIDER_GAP;

  doc.font("Helvetica-Bold").fontSize(11).fillColor(COLORS.ink);
  for (const f of fields) {
    const text = f.label ? `${f.label}: ${f.value}` : f.value;
    doc.text(text, PL_MARGIN, y, { width, height: 15, ellipsis: true });
    y += PL_FIELD_LINE_HEIGHT;
  }

  // Código de barras (abre a OS na aplicação, lido pelo botão "Ler Código")
  // e QR do site, lado a lado — logo a seguir ao último campo (em vez de
  // fixos junto ao fundo da etiqueta), para não deixar um espaço em branco
  // grande entre o texto e os códigos quando há poucos campos (pedido do
  // utilizador de 2026-09-02: "retira o espaço em branco abaixo entre
  // texto e codigos"). A coluna esquerda passou de QR a código de barras
  // (pedido do utilizador de 2026-09-01: "tudo que esteja ligado ao
  // programa de produção seja em código de barras" — o QR do site, à
  // direita, fica QR por não estar ligado à aplicação).
  const qrSize = PL_QR_SIZE;
  const codesGap = 10;
  const barcodeColWidth = width - qrSize - codesGap;
  const qrY = y + PL_CODES_TOP_GAP;
  const dateY = qrY - 14;

  doc
    .fontSize(8.5)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text(formatDate(createdAt), PL_MARGIN, dateY, { width, align: "right" });

  const qr2X = PL_MARGIN + width - qrSize;

  // O código de barras usa "fit" (escala uniforme), nunca width/height
  // fixos, para nunca esticar as barras de forma desigual e arriscar
  // tornar o código ilegível (mesma razão documentada na Etiqueta de
  // Código de Barras, acima). As legendas usam { height, ellipsis: true }
  // — sem isto, se o texto fosse largo de mais para a coluna, o pdfkit
  // "flui" o cursor para além do fundo da página e insere silenciosamente
  // uma segunda página em branco (mesmo problema já documentado ali).
  doc.image(barcodePng, PL_MARGIN, qrY, { fit: [barcodeColWidth, qrSize], align: "center" });

  doc.image(siteQrPng, qr2X, qrY, { width: qrSize, height: qrSize });
  doc
    .fontSize(6.5)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text("Minho Ferragens", qr2X, qrY + qrSize + PL_CAPTION_GAP, {
      width: qrSize,
      height: PL_CAPTION_HEIGHT,
      align: "center",
      ellipsis: true,
    });
}

// ---------------------------------------------------------------------------
// Etiqueta de Chapa Quinada — 102mm de largura, altura dinâmica.
//
// As especificações de uma OS de Chapa Quinada têm vários blocos "Artigo N":
//
//   Artigo 1 — DCCHQ000 Chapa Quinada  Soleiras
//   Acabamento: L. 1100 Sablê
//   Dimensões: 420x20x10x3000
//   Quant.: 6,00 uni
//   V/Ref.: Barbosa e Silva
//
//   Artigo 2 — ...
//
// Cada bloco é um "lote". A etiqueta mostra o lote X/N de forma destacada,
// sem as dimensões (apenas Referência, Acabamento e V/Ref. do cliente).
// ---------------------------------------------------------------------------

export interface ChapasLot {
  /** Índice 0-based no array de lotes. */
  index: number;
  /** Total de lotes nesta OS. */
  total: number;
  /** Código de referência do artigo (ex.: "DCCHQ000"). */
  referencia: string;
  /** Nome do artigo após o código (ex.: "Chapa Quinada  Soleiras"). */
  nome: string;
  /** Valor de Acabamento. */
  acabamento: string;
  /** Valor de V/Ref. (referência do cliente). */
  vRef: string;
}

/**
 * Lê o texto livre de especificações de uma OS de Chapas Quinadas e devolve
 * um array de lotes, um por bloco "Artigo N — …".
 */
export function parseChapasLots(specifications: string | null | undefined): ChapasLot[] {
  if (!specifications) return [];

  // Divide em blocos separados por linhas vazias (ou pelo início de "Artigo N").
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const raw of specifications.split("\n")) {
    const line = raw.trim();
    if (!line) {
      if (current.length) { blocks.push(current); current = []; }
      continue;
    }
    // Novo bloco quando começa com "Artigo N — …" e já há um bloco em curso.
    if (/^Artigo\s+\d+\s*[—-]/i.test(line) && current.length) {
      blocks.push(current); current = [];
    }
    current.push(line);
  }
  if (current.length) blocks.push(current);

  const lots: ChapasLot[] = [];
  for (const block of blocks) {
    const header = block[0] ?? "";
    // "Artigo N — REFCODE Resto do nome"
    const headerMatch = header.match(/^Artigo\s+\d+\s*[—-]\s*(\S+)\s*(.*)/i);
    if (!headerMatch) continue;

    const referencia = headerMatch[1].trim();
    const nome = headerMatch[2].trim();

    const fields: Record<string, string> = {};
    for (const line of block.slice(1)) {
      const m = line.match(/^([^:]+):\s*(.+)$/);
      if (!m) continue;
      fields[m[1].trim().toLowerCase()] = m[2].trim();
    }

    lots.push({
      index: lots.length,
      total: 0, // preenchido abaixo
      referencia,
      nome,
      acabamento: fields["acabamento"] ?? "—",
      vRef: fields["v/ref."] ?? fields["v/ref"] ?? fields["referente a"] ?? "—",
    });
  }

  // Se não encontrou nenhum bloco "Artigo N", tratar a OS inteira como 1 lote único.
  if (lots.length === 0) {
    // Extrair campos key: value das specs
    const fields: Record<string, string> = {};
    for (const line of specifications.split("\n")) {
      const m = line.trim().match(/^([^:]+):\s*(.+)$/);
      if (!m) continue;
      fields[m[1].trim().toLowerCase()] = m[2].trim();
    }
    lots.push({
      index: 0,
      total: 1,
      referencia: "", // será preenchido com productExternalId no route
      nome: "",
      acabamento: fields["acabamento"] ?? "—",
      vRef: fields["v/ref."] ?? fields["v/ref"] ?? fields["referente a"] ?? "—",
    });
    return lots;
  }

  // Preencher total em todos os lotes.
  const total = lots.length;
  for (const lot of lots) lot.total = total;
  return lots;
}

/**
 * Gera PDF de etiquetas de Chapa Quinada — visual igual aos painéis
 * (logo, MINHO FERRAGENS, separador, campos, barcode + QR),
 * mas com "LOTE X/N" em destaque no lugar das dimensões.
 *
 * Gera uma página por lote (1 a totalLotes), todas com os mesmos campos
 * da OS e só o número do lote a variar.
 *
 * @param totalLotes  número de lotes a imprimir (escolhido pelo utilizador)
 */
export async function streamChapasLabelPdf(
  res: Response,
  data: LabelOrderData,
  lot: ChapasLot,
  totalLotes: number
) {
  const [barcodePng, siteQrPng] = await Promise.all([
    generateBarcode(data.externalId),
    generateQrCode(SITE_QR_URL),
  ]);

  // Campos a mostrar: OS, Referência, Acabamento, V/Ref., LOTE X/N
  // Usar mesmo sistema de altura dos painéis (productLabelPageHeight)
  // com um campo extra para o indicador de lote.
  const chapasFields: { label: string | null; value: string }[] = [
    { label: "Ordem de Serviço", value: data.externalId },
    { label: "Referência", value: lot.referencia + (lot.nome ? " — " + lot.nome : "") },
    { label: "Acabamento", value: lot.acabamento },
    { label: "V/Ref.", value: lot.vRef },
  ];

  // Altura calculada como os painéis, com loteLabel (como pageLabel) para
  // reservar espaço extra para o indicador de lote.
  const pageHeight = productLabelPageHeight(chapasFields.length, true /* loteLabel */);

  const doc = new PDFDocument({ margin: PL_MARGIN, autoFirstPage: false });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="etiqueta-chapa-${sanitizeFilename(data.externalId)}.pdf"`
  );
  doc.pipe(res);

  for (let i = 0; i < totalLotes; i++) {
    const loteLabel = `LOTE ${i + 1}/${totalLotes}`;
    doc.addPage({ size: [PRODUCT_LABEL_WIDTH, pageHeight] });
    renderChapasLabelPage(doc, chapasFields, barcodePng, siteQrPng, data.createdAt, loteLabel);
  }

  doc.end();
}

/**
 * Desenha uma página da Etiqueta de Chapa Quinada — igual a renderProductLabelPage
 * mas com o indicador de lote (ex.: "LOTE 1/2") em destaque azul em vez de
 * "Artigo X de Y" neutral.
 */
function renderChapasLabelPage(
  doc: PDFKit.PDFDocument,
  fields: { label: string | null; value: string }[],
  barcodePng: Buffer,
  siteQrPng: Buffer,
  createdAt: string,
  loteLabel: string
) {
  const width = PRODUCT_LABEL_WIDTH - PL_MARGIN * 2;

  // Logótipo centrado.
  const logoSize = PL_LOGO_SIZE;
  const logoX = PL_MARGIN + (width - logoSize) / 2;
  doc.image(LOGO_PNG, logoX, PL_MARGIN, { width: logoSize, height: logoSize });

  let y = PL_MARGIN + logoSize + 8;
  doc
    .fontSize(13)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text("MINHO FERRAGENS", PL_MARGIN, y, { width, align: "center" });
  y += PL_TITLE_LINE_HEIGHT;
  doc
    .fontSize(8)
    .fillColor(COLORS.muted)
    .font("Helvetica-Oblique")
    .text("JPDC - MYNHOFERRAGENS, LDA", PL_MARGIN, y, { width, align: "center" });
  y += PL_SUBTITLE_LINE_HEIGHT;

  // Indicador de lote em destaque azul (ocupa PL_PAGE_LABEL_HEIGHT, igual ao pageLabel dos painéis).
  doc
    .fontSize(10)
    .fillColor(COLORS.primary)
    .font("Helvetica-Bold")
    .text(loteLabel, PL_MARGIN, y, { width, align: "center" });
  y += PL_PAGE_LABEL_HEIGHT;

  // Separador.
  doc
    .moveTo(PL_MARGIN, y)
    .lineTo(PRODUCT_LABEL_WIDTH - PL_MARGIN, y)
    .strokeColor(COLORS.border)
    .lineWidth(1)
    .stroke();
  y += PL_DIVIDER_GAP;

  // Campos.
  doc.font("Helvetica-Bold").fontSize(11).fillColor(COLORS.ink);
  for (const f of fields) {
    const text = f.label ? `${f.label}: ${f.value}` : f.value;
    doc.text(text, PL_MARGIN, y, { width, height: 15, ellipsis: true });
    y += PL_FIELD_LINE_HEIGHT;
  }

  // Barcode + QR — igual aos painéis.
  const qrSize = PL_QR_SIZE;
  const codesGap = 10;
  const barcodeColWidth = width - qrSize - codesGap;
  const qrY = y + PL_CODES_TOP_GAP;
  const dateY = qrY - 14;

  doc
    .fontSize(8.5)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text(formatDate(createdAt), PL_MARGIN, dateY, { width, align: "right" });

  const qr2X = PL_MARGIN + width - qrSize;
  doc.image(barcodePng, PL_MARGIN, qrY, { fit: [barcodeColWidth, qrSize], align: "center" });
  doc.image(siteQrPng, qr2X, qrY, { width: qrSize, height: qrSize });
  doc
    .fontSize(6.5)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text("Minho Ferragens", qr2X, qrY + qrSize + PL_CAPTION_GAP, {
      width: qrSize,
      height: PL_CAPTION_HEIGHT,
      align: "center",
      ellipsis: true,
    });
}

export async function streamProductLabelPdf(res: Response, data: LabelOrderData) {
  const [barcodePng, siteQrPng] = await Promise.all([
    generateBarcode(data.externalId),
    generateQrCode(SITE_QR_URL),
  ]);

  // Uma página por artigo (ver cabeçalho acima) — no caso normal de um só
  // artigo, splitArticleBlocks devolve um único bloco e o comportamento é
  // idêntico ao de antes desta funcionalidade (uma única página, sem
  // indicador "Artigo X de Y").
  const blocks = splitArticleBlocks(data.specifications);
  const referencia = extractSharedReferencia(data.specifications);

  const doc = new PDFDocument({
    margin: PL_MARGIN,
    autoFirstPage: false,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="etiqueta-produto-${sanitizeFilename(data.externalId)}.pdf"`
  );
  doc.pipe(res);

  // Uma etiqueta por unidade física — uma linha de artigo com Quant. 3 sai em
  // três páginas idênticas, tal como já acontecia na Etiqueta de Mosquiteira
  // (pedido do utilizador de 2026-09-08, com a OS 2026/998: "é importante que
  // onde tem 3 unidades saem 3 etiquetas"). O indicador "Artigo X de Y"
  // conta artigos (blocos), não páginas/unidades — por isso mantém-se igual
  // em todas as páginas de um mesmo artigo.
  blocks.forEach((block, i) => {
    const fields = buildProductLabelFieldsForBlock(block, referencia, data.externalId);
    const pageLabel = blocks.length > 1 ? `Artigo ${i + 1} de ${blocks.length}` : null;
    const pageHeight = productLabelPageHeight(fields.length, !!pageLabel);
    const count = unitCountFromSpecs(block);
    for (let u = 0; u < count; u++) {
      doc.addPage({ size: [PRODUCT_LABEL_WIDTH, pageHeight] });
      renderProductLabelPage(doc, fields, barcodePng, siteQrPng, data.createdAt, pageLabel);
    }
  });

  doc.end();
}

// ---------------------------------------------------------------------------
// Etiqueta de mosquiteira — categoria "Mosquiteiras" (pedido do utilizador de
// 2026-09-02: "cria etiqueta para mosquiteira", com foto de referência da
// etiqueta em papel já usada nas caixas: logótipo, COD., descrição do
// produto com a medida, QUANT. e um código QR — e confirmado por ele: "1
// para cada unidade tem que ter [só] uma altura").
//
// Ao contrário da Etiqueta do Produto (Modelo/Acabamento/Enchimento/
// Espessura/Vidro/Medida), a Ordem Serviço de uma mosquiteira não tem um
// campo "Modelo:" nem "Dimensões:" — a largura/altura vêm impressas sem
// rótulo, no formato "Larg. 1370 * Alt. 1000" (ver OS 2026/432 real,
// enviada pelo utilizador como exemplo). goldylocksPdfParser.ts foi
// alargado para reconhecer este formato como "Dimensões:", por isso chega
// aqui já normalizado.
//
// A Etiqueta de Mosquiteira passou a ter o seu próprio conjunto de tamanhos
// mais compacto (ver MOSQ_* mais abaixo), em vez de reutilizar
// renderProductLabelPage/productLabelPageHeight da Etiqueta do Produto como
// acontecia até 2026-09-16 — ver essa mudança logo a seguir a esta nota.
//
// "1 para cada unidade": uma linha de artigo com Quant. 3, por exemplo, sai
// em três páginas de etiqueta separadas (uma por unidade física), todas
// idênticas e todas a mostrar "Quant.: 1" — nunca o total da linha. E,
// porque o utilizador confirmou que todas as etiquetas da mesma Ordem de
// Serviço devem sair com a mesma altura entre si, a altura é calculada uma
// só vez (a partir do bloco com mais campos) e aplicada a todas as páginas,
// em vez de variar por bloco como acontece na Etiqueta do Produto.
//
// Mantém-se o mesmo par de códigos da Etiqueta do Produto — código de
// barras da Ordem de Serviço (abre a OS na aplicação) e QR do site — em vez
// de replicar exatamente o único QR do modelo em papel (que é uma etiqueta
// antiga, anterior à aplicação, e cujo conteúdo não é rastreável); mantém
// também o formato de data já usado no resto da aplicação (DD/MM/AAAA), em
// vez do "08.01.26" do modelo em papel. Ambas as escolhas ficam fáceis de
// reverter se não for isto que o utilizador quer.
//
// Nota sobre um conjunto de tamanhos ML_* mais compacto que chegou a
// existir aqui (fonte menor, logótipo menor, códigos menores — pedido do
// utilizador de 2026-09-02: "apenas tenta que não seja tão comprida"), com
// altura de página à volta de 73mm: foi revertido no mesmo dia depois de o
// utilizador reportar que a impressora Brother QL-1100 recusava imprimir
// essa etiqueta ("o rolo de etiquetas ou a fita dentro da máquina não
// corresponde ao selecionado na aplicação"). O conjunto MOSQ_* abaixo
// (2026-09-16) foi desenhado com isto em mente: mais compacto do que o
// desenho partilhado com a Etiqueta do Produto (que ronda os 110mm), mas
// com uma altura (~85-95mm) claramente acima dos ~73mm que falharam.
//
// Rotação de 90º — tentada, revertida, restaurada e depois revertida outra
// vez, tudo em 2026-09-16/17: uma foto de uma etiqueta já impressa (OS
// 2026/443) veio com anotações a vermelho "Menos espaço" e uma frase pouco
// legível junto ao logótipo, esclarecida como "rodar 90º" — implementada
// (conteúdo desenhado num sistema de coordenadas rodado 90º, largura da
// página sempre fixa em PRODUCT_LABEL_WIDTH), testada a sério na impressora
// e aprovada ("Está bem assim"), com o espaço em branco no fim eliminado a
// seguir (escala uniforme). O utilizador pediu depois, olhando só para uma
// PRÉ-VISUALIZAÇÃO no ecrã, para reverter para "ao alto" (vertical, como a
// Etiqueta do Produto); ao imprimir essa versão a sério reportou que saía de
// lado outra vez ("continua no sentido errado"), o que levou a restaurar a
// rotação — mas dessa vez com fotos que pareciam mostrar a etiqueta antiga
// (modelo DCMOSQ000) como referência de orientação correta.
//
// Sem novo teste de impressão real entretanto, o utilizador pediu para
// voltar à vertical, desta vez explicitamente aceitando a troca: "prefiro
// que metas a letra mais pequena ou a linha da descrição em duas linhas mas
// que metas na vertical" — ou seja, prioriza a orientação vertical (como a
// Etiqueta do Produto) sobre caber tudo numa única linha, e autoriza
// encolher a fonte dos campos e/ou deixar a Descrição (normalmente o texto
// mais comprido, ex.: "Descrição: Mosquiteria de enrolar Vertical Lacado
// Standard") quebrar em duas linhas em vez de cortar com "…". Implementado
// em mosquiteiraFieldFontSize (encolhe a fonte para caber os restantes
// campos, ignorando a Descrição nesse cálculo) e no aviso de "precisa de 2
// linhas" calculado em streamMosquiteiraLabelPdf, usado ao desenhar (
// renderMosquiteiraLabelPage). Sem rotação — conteúdo desenhado normalmente,
// tal como a Etiqueta do Produto (painéis) sempre esteve.
//
// 2026-09-17, mais tarde no mesmo dia — ALTURA FIXA: ao tentar imprimir a
// etiqueta desta versão (vertical) no Adobe Reader/Acrobat, o driver da
// Brother QL-1100 recusou o trabalho: "O rolo de etiquetas ou a fita dentro
// da máquina não corresponde ao(à) seleccionado(a) na aplicação", com a
// caixa de diálogo a mostrar o documento como "103mm x 164mm" contra a fita
// carregada "102mm / Fita contínua". Ora o nosso PDF para esta OS tem, na
// prática, ~103×90mm — os "164mm" não vêm do PDF gerado, mas sim do valor
// FIXO usado historicamente pela Etiqueta do Produto antes de esta passar a
// ser dinâmica. Isto indica que o Acrobat/driver da Brother, pelo menos
// neste posto, está a usar um tamanho de papel personalizado
// pré-registado/em cache (164mm) em vez de ler a altura real de cada PDF —
// ou seja, tamanhos de página dinâmicos por documento não são fiáveis neste
// fluxo de impressão. O utilizador, questionado, confirmou explicitamente
// querer mudar o código para uma altura FIXA, à semelhança da Etiqueta do
// Produto ("Muda o código para uma altura fixa (como a Etiqueta do
// Produto)"). MOSQ_FIXED_PAGE_HEIGHT passou então a usar os mesmos 164mm
// que o driver já esperava, em vez de mosquiteiraLabelPageHeight calculada
// a partir do conteúdo.
//
// CONFIRMADO FISICAMENTE (foto da etiqueta impressa, OS 2026/443, mesmo
// dia): com os 164mm fixos a impressão já não deu erro E saiu na orientação
// correta — direita, legível de cima para baixo, tal como o desenho
// vertical deste ficheiro (a rotação de 90º NÃO foi necessária desta vez).
// A questão da orientação (ver notas anteriores sobre "sai de lado") fica
// assim resolvida para este código, mas a foto também mostrou um espaço em
// branco grande no fim da etiqueta (a diferença entre os ~90-100mm que o
// conteúdo desta OS ocupa e os 164mm fixos) — o utilizador pediu a seguir
// para reduzir esse desperdício ("agora é só tirar o excesso do espaço em
// branco"). Questionado sobre como preferia resolver isto (sabendo que
// diminuir a altura fixa reabre o risco do erro "não corresponde ao
// selecionado", a não ser que o tamanho de papel personalizado nas
// propriedades da impressora/Acrobat seja também atualizado manualmente,
// uma única vez, para o novo valor), escolheu baixar a altura fixa para
// perto de 100mm em vez de manter os 164mm ou voltar à altura dinâmica.
//
// Essa versão de 100mm foi testada sem primeiro atualizar o tamanho de
// papel personalizado na impressora/Acrobat (continuava em 164mm) — o
// resultado NÃO foi o erro "não corresponde ao selecionado" de antes, mas a
// etiqueta saiu deitada/rodada ("assim está atravessada... era como estava
// antes mas mais curta no comprimento"): o Acrobat, ao ver um PDF mais
// pequeno do que o tamanho de papel personalizado registado, tentou
// "ajustar"/rodar o conteúdo em vez de recusar de imediato. A ÚNICA
// combinação já confirmada fisicamente a funcionar bem (sem erro E na
// vertical, sem rodar) continua a ser 164mm no código == 164mm na definição
// da impressora — por isso MOSQ_FIXED_PAGE_HEIGHT voltou a 164mm.
//
// Para não voltar a ter um espaço em branco morto no fim (o motivo de ter
// descido para 100mm), o espaço sobrante entre os 164mm fixos e a altura
// real do conteúdo já não ficava todo depois do código QR: era reservado
// como espaço extra ANTES dos códigos (mosquiteiraCodesGap), empurrando o
// código de barras/QR para perto do fim da etiqueta em vez de os deixar
// logo a seguir aos campos seguidos de um vazio grande.
//
// 2026-09-17, ainda mais tarde no mesmo dia — olhando para essa versão de
// 164mm com os códigos junto ao fim (print preview no Adobe Acrobat, ainda
// sem testar fisicamente), o utilizador pediu o oposto do que se tinha
// acabado de fazer: "tens que puxar os codigos para cima e por a altura
// mais curta cerca de 9cm" — ou seja, ENCURTAR de volta a página (~90mm,
// não os 164mm) E trazer os códigos de volta para logo a seguir ao texto
// (não esticados/empurrados para o fim). Confirmado que continua a ser
// para a Brother QL-1100 (não outra impressora qualquer que apareça
// selecionada no diálogo de impressão do Acrobat, como a Konica Minolta
// que aparecia por defeito nesse ecrã).
//
// Isto volta a expor o MESMO risco já documentado acima: da última vez que
// o código gerou uma altura mais pequena do que os 164mm registados na
// impressora/Acrobat sem essa definição ter sido também atualizada, o
// resultado não foi um erro — foi a etiqueta a sair rodada. Por isso,
// desta vez, ANTES de testar a imprimir com este novo valor (~90mm), é
// preciso ir às propriedades da impressora Brother/Adobe Acrobat (o mesmo
// sítio onde estava registado o "103mm x 164mm") e mudar o tamanho de
// papel personalizado selecionado para 103mm x 90mm — sem isso, o mesmo
// problema (rodar em vez de recusar) pode voltar a acontecer.
//
// MOSQ_FIXED_PAGE_HEIGHT desceu por isso de 164mm para 90mm, e o espaço
// entre os campos e os códigos voltou a ser o MOSQ_CODES_TOP_GAP fixo
// (pequeno, logo a seguir ao texto) em vez de esticado
// (mosquiteiraCodesGap foi removida) — o conteúdo típico já ronda os
// 85-90mm, por isso a 90mm sobra pouco ou nenhum espaço em branco mesmo
// sem esticar nada.
// ---------------------------------------------------------------------------

interface MosquiteiraBlock {
  codigoArtigo: string;
  descricaoArtigo: string;
  specs: Record<string, string>;
}

/**
 * Tal como splitArticleBlocks, mas guardando também o código e a descrição
 * do artigo (lidos do título "Artigo N — CODIGO Descrição") — a Etiqueta do
 * Produto não precisa disto (usa antes o "Modelo:" do corpo), mas a
 * Etiqueta de Mosquiteira mostra sempre um campo "COD." e "Descrição"
 * próprios. Quando a OS só tem um artigo (sem esses títulos, o caso mais
 * comum), usa antes o produto associado à própria Ordem de Serviço.
 */
function splitMosquiteiraBlocks(
  specifications: string | null | undefined,
  fallbackCode: string,
  fallbackName: string
): MosquiteiraBlock[] {
  if (!specifications) {
    return [{ codigoArtigo: fallbackCode, descricaoArtigo: fallbackName, specs: {} }];
  }
  const headerRe = /^Artigo \d+\s*—\s*(\S+)(?:\s+(.*))?$/gm;
  const headers = [...specifications.matchAll(headerRe)];
  if (headers.length === 0) {
    return [{ codigoArtigo: fallbackCode, descricaoArtigo: fallbackName, specs: parseSpecLines(specifications) }];
  }

  const blocks: MosquiteiraBlock[] = [];
  for (let i = 0; i < headers.length; i++) {
    const start = headers[i].index! + headers[i][0].length;
    const end = i + 1 < headers.length ? headers[i + 1].index! : specifications.length;
    blocks.push({
      codigoArtigo: headers[i][1],
      descricaoArtigo: headers[i][2]?.trim() || fallbackName,
      specs: parseSpecLines(specifications.slice(start, end)),
    });
  }
  return blocks;
}

function buildMosquiteiraFieldsForBlock(block: MosquiteiraBlock): { label: string | null; value: string }[] {
  const fields: { label: string | null; value: string }[] = [];
  fields.push({ label: "COD.", value: block.codigoArtigo });
  fields.push({ label: "Descrição", value: block.descricaoArtigo });

  // Sem rótulo "Dim." à frente — só o valor (ex.: "Larg. 1370 x Alt. 1000"),
  // tal como o N/Ref. na Etiqueta do Produto (pedido do utilizador de
  // 2026-09-16, com foto anotada da etiqueta impressa da OS 2026/432:
  // risco a vermelho sobre a palavra "Dim.").
  const dimensoes = block.specs["dimensões"] ?? block.specs["dimensoes"] ?? block.specs["medida"];
  if (dimensoes) fields.push({ label: null, value: dimensoes });

  if (block.specs["acabamento"]) fields.push({ label: "Acabamento", value: block.specs["acabamento"] });

  // Sempre "1" — cada unidade física tem a sua própria etiqueta (ver
  // unitCountFromSpecs). Sem linha "Ordem de Serviço" (pedido do
  // utilizador de 2026-09-02: "apaga a linha da ordem de serviço") — o
  // código de barras por baixo já identifica a OS.
  fields.push({ label: "Quant.", value: "1" });
  return fields;
}

// Tamanho de letra maior a testar primeiro (e mínimo abaixo do qual já não
// se tenta encolher mais) — ver mosquiteiraFieldFontSize.
const MOSQ_FIELD_FONT_MAX = 10;
const MOSQ_FIELD_FONT_MIN = 6.5;

// ---------------------------------------------------------------------------
// Tamanhos próprios da Etiqueta de Mosquiteira — mais compactos do que os
// PL_* da Etiqueta do Produto (pedido do utilizador de 2026-09-16, com foto
// anotada da etiqueta impressa da OS 2026/432: menos espaço em branco no
// topo, logótipo mais pequeno, menos espaço antes do código de barras, e
// código de barras/QR mais pequenos). Ao contrário da tentativa ML_* de
// 2026-09-02 (revertida por a impressora Brother QL-1100 ter recusado
// imprimir uma etiqueta de ~73mm de altura — ver nota mais acima), estes
// valores foram escolhidos para chegar a uma altura sensivelmente menor do
// que a da Etiqueta do Produto mas ainda claramente acima desse limite
// problemático (~85-95mm consoante o número de campos, contra os ~110mm de
// antes e os ~73mm que falharam) — a testar na mesma impressora antes de
// confiar cegamente nisto para todas as etiquetas.
// ---------------------------------------------------------------------------
const MOSQ_MARGIN = 10;
const MOSQ_LOGO_SIZE = 32;
// Espaço entre o logótipo e o título, e entre os campos e o código de
// barras/QR — apertados de 6/12 para 4/8 (pedido do utilizador de
// 2026-09-16, segunda ronda, anotações "Menos espaço" junto ao logótipo e
// junto ao código de barras/QR na foto da OS 2026/443).
const MOSQ_LOGO_GAP = 4;
const MOSQ_TITLE_LINE_HEIGHT = 15;
const MOSQ_SUBTITLE_LINE_HEIGHT = 13;
const MOSQ_DIVIDER_GAP = 10;
const MOSQ_CODES_TOP_GAP = 8;
const MOSQ_QR_SIZE = 52;
const MOSQ_CAPTION_GAP = 3;
const MOSQ_CAPTION_HEIGHT = 8;

function mosquiteiraFieldLineHeight(fieldFontSize: number): number {
  return Math.max(14, fieldFontSize + 5);
}

/**
 * Escolhe o maior tamanho de letra (entre MOSQ_FIELD_FONT_MAX e
 * MOSQ_FIELD_FONT_MIN) com que todos os campos, EXCETO a "Descrição", cabem
 * numa única linha. A Descrição fica de fora deste cálculo de propósito —
 * é normalmente o texto mais comprido (ex.: "Descrição: Mosquiteria de
 * enrolar Vertical Lacado Standard") e, em vez de forçar uma fonte minúscula
 * só por causa dela, pode antes quebrar em duas linhas (ver
 * streamMosquiteiraLabelPdf/renderMosquiteiraLabelPage) — pedido do
 * utilizador de 2026-09-17: "prefiro que metas a letra mais pequena ou a
 * linha da descrição em duas linhas mas que metas na vertical". O mesmo
 * tamanho é depois usado em todas as páginas desta OS, para manter o mesmo
 * aspeto em todas as etiquetas impressas de seguida.
 */
function mosquiteiraFieldFontSize(
  doc: PDFKit.PDFDocument,
  allFields: { label: string | null; value: string }[],
  width: number
): number {
  doc.font("Helvetica-Bold");
  const fitsAt = (size: number) => {
    doc.fontSize(size);
    return allFields.every((f) => {
      if (f.label === "Descrição") return true; // pode passar para 2 linhas
      const text = f.label ? `${f.label}: ${f.value}` : f.value;
      return doc.widthOfString(text) <= width;
    });
  };
  let size = MOSQ_FIELD_FONT_MAX;
  while (size > MOSQ_FIELD_FONT_MIN && !fitsAt(size)) {
    size -= 0.5;
  }
  return size;
}

/**
 * Se, mesmo depois de mosquiteiraFieldFontSize escolher o tamanho de letra,
 * o texto da Descrição ainda não couber numa única linha, esta função avisa
 * disso — usado tanto para reservar espaço a mais na página
 * (mosquiteiraLabelPageHeight) como para desenhar a segunda linha
 * (renderMosquiteiraLabelPage).
 */
function mosquiteiraDescricaoNeedsWrap(
  doc: PDFKit.PDFDocument,
  descricaoText: string,
  fieldFontSize: number,
  width: number
): boolean {
  doc.font("Helvetica-Bold").fontSize(fieldFontSize);
  return doc.widthOfString(`Descrição: ${descricaoText}`) > width;
}

// Altura FIXA da página (em vez de calculada a partir do conteúdo) — pedido
// explícito do utilizador de 2026-09-17 depois de o driver da Brother
// QL-1100/Adobe Acrobat recusar imprimir por a folha de diálogo esperar
// "103mm x 164mm" em vez da altura dinâmica (~90mm) que o código gerava (ver
// nota no cabeçalho do ficheiro). Passou por 164mm (confirmado fisicamente
// a funcionar, mas com espaço em branco grande no fim) e por uma tentativa
// de 100mm sem atualizar a impressora (etiqueta saiu rodada). Desceu depois
// para 90mm ("cerca de 9cm", pedido do utilizador, com os códigos puxados
// de volta para logo a seguir ao texto) — IMPORTANTE: tal como da vez
// anterior que este valor mudou, é preciso atualizar manualmente o tamanho
// de papel personalizado nas propriedades da impressora Brother/Adobe
// Acrobat para 103mm x 90mm antes de testar a imprimir, ou o mesmo
// problema (etiqueta a sair rodada, ver nota no cabeçalho do ficheiro) pode
// voltar a acontecer.
const MOSQ_FIXED_PAGE_HEIGHT = 90 * 2.83465;

/**
 * Verifica se o conteúdo (campos + eventual 2ª linha da Descrição), com o
 * espaço normal antes dos códigos (MOSQ_CODES_TOP_GAP), cabe dentro de
 * MOSQ_FIXED_PAGE_HEIGHT — usado só como rede de segurança para evitar
 * conteúdo cortado no caso raro de uma OS com muitos campos; nesse caso a
 * altura cresce além dos 90mm fixos em vez de cortar o conteúdo.
 */
function mosquiteiraContentHeight(fieldsCount: number, fieldFontSize: number, wrapDescricao: boolean): number {
  let y = MOSQ_MARGIN + MOSQ_LOGO_SIZE + MOSQ_LOGO_GAP;
  y += MOSQ_TITLE_LINE_HEIGHT;
  y += MOSQ_SUBTITLE_LINE_HEIGHT;
  y += MOSQ_DIVIDER_GAP;
  const fieldLineHeight = mosquiteiraFieldLineHeight(fieldFontSize);
  y += fieldsCount * fieldLineHeight;
  // A Descrição ocupa uma linha extra quando não coube numa só — ver
  // mosquiteiraDescricaoNeedsWrap.
  if (wrapDescricao) y += fieldLineHeight;
  const qrY = y + MOSQ_CODES_TOP_GAP;
  const contentBottom = qrY + MOSQ_QR_SIZE + MOSQ_CAPTION_GAP + MOSQ_CAPTION_HEIGHT;
  return contentBottom + MOSQ_MARGIN;
}

/**
 * Desenha uma página da Etiqueta de Mosquiteira — à parte de
 * renderProductLabelPage (que continua a servir só a Etiqueta do Produto)
 * porque esta tem o seu próprio conjunto de tamanhos, mais compacto (ver
 * MOSQ_* acima). Na vertical, tal como a Etiqueta do Produto — sem rotação
 * (ver a nota no cabeçalho do ficheiro sobre a rotação de 90º, tentada,
 * revertida, restaurada e revertida outra vez).
 */
function renderMosquiteiraLabelPage(
  doc: PDFKit.PDFDocument,
  fields: { label: string | null; value: string }[],
  barcodePng: Buffer,
  siteQrPng: Buffer,
  createdAt: string,
  fieldFontSize: number,
  wrapDescricao: boolean
) {
  const width = PRODUCT_LABEL_WIDTH - MOSQ_MARGIN * 2;

  const logoSize = MOSQ_LOGO_SIZE;
  const logoX = MOSQ_MARGIN + (width - logoSize) / 2;
  doc.image(LOGO_PNG, logoX, MOSQ_MARGIN, { width: logoSize, height: logoSize });

  // O título/subtítulo levam sempre `height` (+ `ellipsis` no subtítulo, que
  // é o único com risco real de não caber) por segurança — sem isto, se o
  // texto não coubesse na largura dada, o pdfkit "flui" o cursor para além
  // do fundo da página e insere sozinho uma segunda página em branco (mesmo
  // problema documentado nas outras etiquetas — ver cabeçalho do ficheiro).
  let y = MOSQ_MARGIN + logoSize + MOSQ_LOGO_GAP;
  doc
    .fontSize(10)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text("MINHO FERRAGENS", MOSQ_MARGIN, y, {
      width,
      height: MOSQ_TITLE_LINE_HEIGHT,
      align: "center",
      ellipsis: true,
    });
  y += MOSQ_TITLE_LINE_HEIGHT;
  doc
    .fontSize(6.5)
    .fillColor(COLORS.muted)
    .font("Helvetica-Oblique")
    .text("JPDC - MYNHOFERRAGENS, LDA", MOSQ_MARGIN, y, {
      width,
      height: MOSQ_SUBTITLE_LINE_HEIGHT,
      align: "center",
      ellipsis: true,
    });
  y += MOSQ_SUBTITLE_LINE_HEIGHT;

  doc
    .moveTo(MOSQ_MARGIN, y)
    .lineTo(PRODUCT_LABEL_WIDTH - MOSQ_MARGIN, y)
    .strokeColor(COLORS.border)
    .lineWidth(1)
    .stroke();
  y += MOSQ_DIVIDER_GAP;

  const fieldLineHeight = mosquiteiraFieldLineHeight(fieldFontSize);
  doc.font("Helvetica-Bold").fontSize(fieldFontSize).fillColor(COLORS.ink);
  for (const f of fields) {
    const text = f.label ? `${f.label}: ${f.value}` : f.value;
    // A Descrição pode ocupar duas linhas (o pdfkit quebra sozinho dentro da
    // largura dada, já que não passamos `lineBreak: false`) — as restantes
    // mantêm-se numa única linha, com "…" como rede de segurança em caso
    // extremo.
    const isDescricao = f.label === "Descrição";
    const rowHeight = isDescricao && wrapDescricao ? fieldLineHeight * 2 : fieldLineHeight;
    doc.text(text, MOSQ_MARGIN, y, { width, height: rowHeight - 1, ellipsis: true });
    y += rowHeight;
  }

  const qrSize = MOSQ_QR_SIZE;
  const codesGap = 8;
  const barcodeColWidth = width - qrSize - codesGap;
  const qrY = y + MOSQ_CODES_TOP_GAP;
  const dateY = qrY - 11;

  doc
    .fontSize(6.5)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text(formatDate(createdAt), MOSQ_MARGIN, dateY, { width, height: 11, align: "right", ellipsis: true });

  const qr2X = MOSQ_MARGIN + width - qrSize;
  doc.image(barcodePng, MOSQ_MARGIN, qrY, { fit: [barcodeColWidth, qrSize], align: "center" });
  doc.image(siteQrPng, qr2X, qrY, { width: qrSize, height: qrSize });
  doc
    .fontSize(5.5)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text("Minho Ferragens", qr2X, qrY + qrSize + MOSQ_CAPTION_GAP, {
      width: qrSize,
      height: MOSQ_CAPTION_HEIGHT,
      align: "center",
      ellipsis: true,
    });
}

export async function streamMosquiteiraLabelPdf(res: Response, data: LabelOrderData) {
  const [barcodePng, siteQrPng] = await Promise.all([
    generateBarcode(data.externalId),
    generateQrCode(SITE_QR_URL),
  ]);

  const doc = new PDFDocument({ margin: MOSQ_MARGIN, autoFirstPage: false });

  const blocks = splitMosquiteiraBlocks(data.specifications, data.productExternalId, data.productName);
  const fieldsPerBlock = blocks.map(buildMosquiteiraFieldsForBlock);

  // Um só tamanho de letra para todas as páginas desta OS — calculado a
  // partir dos campos de todos os artigos (exceto a Descrição, que pode
  // quebrar em duas linhas — ver mosquiteiraFieldFontSize), para que todas
  // as etiquetas impressas a seguir tenham o mesmo aspeto.
  const width = PRODUCT_LABEL_WIDTH - MOSQ_MARGIN * 2;
  const fieldFontSize = mosquiteiraFieldFontSize(doc, fieldsPerBlock.flat(), width);

  // Se a Descrição de QUALQUER artigo desta OS precisar de 2 linhas a este
  // tamanho de letra, reserva-se esse espaço extra em TODAS as páginas —
  // tal como o tamanho de letra e a altura já eram partilhados por toda a
  // OS, para todas as etiquetas saírem com o mesmo aspeto entre si.
  const wrapDescricao = fieldsPerBlock.some((fields) => {
    const descricao = fields.find((f) => f.label === "Descrição");
    return !!descricao && mosquiteiraDescricaoNeedsWrap(doc, descricao.value, fieldFontSize, width);
  });

  // Uma etiqueta por unidade física — uma linha de artigo com Quant. 3 sai
  // em três páginas idênticas (pedido do utilizador de 2026-09-02: "1 para
  // cada unidade").
  const pages = fieldsPerBlock.flatMap((fields, i) => {
    const count = unitCountFromSpecs(blocks[i].specs);
    return Array.from({ length: count }, () => fields);
  });

  // Todas as etiquetas desta Ordem de Serviço saem com a mesma altura entre
  // si — FIXA (90mm, ver MOSQ_FIXED_PAGE_HEIGHT) em vez de calculada a
  // partir do conteúdo, para corresponder ao tamanho de papel personalizado
  // que o driver da Brother QL-1100/Adobe Acrobat espera neste posto (ver
  // nota no cabeçalho do ficheiro — LEMBRETE: essa definição da impressora
  // tem de ser atualizada manualmente para 103x90mm antes de testar a
  // imprimir). mosquiteiraContentHeight serve só de rede de segurança: se o
  // conteúdo desta OS precisar mesmo de mais espaço do que os 90mm fixos
  // (caso raro, muitos campos), a altura cresce em vez de cortar o
  // conteúdo.
  const maxFieldsCount = Math.max(...pages.map((fields) => fields.length));
  const contentHeight = mosquiteiraContentHeight(maxFieldsCount, fieldFontSize, wrapDescricao);
  const pageHeight = Math.max(MOSQ_FIXED_PAGE_HEIGHT, contentHeight);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="etiqueta-mosquiteira-${sanitizeFilename(data.externalId)}.pdf"`
  );
  doc.pipe(res);

  pages.forEach((fields) => {
    doc.addPage({ size: [PRODUCT_LABEL_WIDTH, pageHeight] });
    renderMosquiteiraLabelPage(doc, fields, barcodePng, siteQrPng, data.createdAt, fieldFontSize, wrapDescricao);
  });

  doc.end();
}

// ---------------------------------------------------------------------------
// Etiqueta de Pó (caixa de tinta em pó) — pedido do utilizador de
// 2026-10-13: "uma etiqueta para pôr em cada caixa com código de barras para
// ser mais fácil fazer entrada e saída de pós", "pequena mas respeita a
// largura", com "código de barras, QR e logo", "marca" e "referência do pó",
// e "igual às dos painéis".
//
// Mesmo rolo e impressora das etiquetas dos painéis e das mosquiteiras
// (Brother QL-1100, rolo contínuo DK-22243 de 102mm): a largura é sempre a
// do rolo (PRODUCT_LABEL_WIDTH). A altura é FIXA em 90mm, a mesma da
// Etiqueta de Mosquiteira — ver a longa nota acima sobre o driver da Brother
// /Adobe Acrobat, que só imprime bem quando a altura do PDF coincide com o
// tamanho de papel personalizado registado na impressora (103 x 90mm).
// Usar exatamente a mesma altura evita ter de mudar essa definição.
//
// O código de barras (Code128) e o QR levam ambos o "Código" do pó — é isso
// que o botão "Ler Código" da aplicação procura para abrir o pó e registar a
// entrada/saída. O QR é uma segunda forma de leitura, mais rápida de apanhar
// com a câmara do telemóvel do que o código de barras.
// ---------------------------------------------------------------------------

export interface PowderLabelData {
  referencia: string;
  marca: string; // marca do alumínio (ex.: Cortizo)
  marcaPo?: string | null; // marca do pó (ex.: Interpon)
  codigo: string;
  ral?: string | null;
}

const POWDER_LABEL_HEIGHT = 70 * 2.83465;
const PW_MARGIN = 10;
const PW_LOGO_SIZE = 30;

async function generatePowderBarcode(text: string): Promise<Buffer> {
  return bwipjs.toBuffer({
    bcid: "code128",
    text,
    scale: 3,
    height: 12,
    includetext: true,
    textxalign: "center",
    textsize: 9,
  });
}

function renderPowderLabelPage(
  doc: PDFKit.PDFDocument,
  data: PowderLabelData,
  barcodePng: Buffer,
  qrPng: Buffer
) {
  const width = PRODUCT_LABEL_WIDTH - PW_MARGIN * 2;

  // Cabeçalho compacto: logótipo à esquerda e nome da empresa ao lado (em vez
  // de centrado por cima, como nos painéis) para poupar altura e deixar o
  // espaço para a marca/referência e para os códigos.
  doc.image(LOGO_PNG, PW_MARGIN, PW_MARGIN, { width: PW_LOGO_SIZE, height: PW_LOGO_SIZE });
  const headerX = PW_MARGIN + PW_LOGO_SIZE + 8;
  const headerWidth = width - PW_LOGO_SIZE - 8;
  doc
    .fontSize(11)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text("MINHO FERRAGENS", headerX, PW_MARGIN + 4, { width: headerWidth, height: 13, ellipsis: true });
  doc
    .fontSize(6.5)
    .fillColor(COLORS.muted)
    .font("Helvetica-Oblique")
    .text("JPDC - MYNHOFERRAGENS, LDA", headerX, PW_MARGIN + 18, { width: headerWidth, height: 9, ellipsis: true });

  let y = PW_MARGIN + PW_LOGO_SIZE + 6;
  doc
    .moveTo(PW_MARGIN, y)
    .lineTo(PRODUCT_LABEL_WIDTH - PW_MARGIN, y)
    .strokeColor(COLORS.border)
    .lineWidth(1)
    .stroke();
  y += 8;

  // Marca (pequena, em cima) e Referência do pó (em destaque) — o que se
  // procura com os olhos na prateleira.
  doc
    .fontSize(10)
    .fillColor(COLORS.muted)
    .font("Helvetica-Bold")
    .text(
      [data.marcaPo, data.marca]
        .filter((v) => v && v.trim() && v.trim() !== "---")
        .join("  ·  ")
        .toUpperCase(),
      PW_MARGIN,
      y,
      { width, height: 13, ellipsis: true }
    );
  y += 14;

  doc
    .fontSize(17)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text(data.referencia, PW_MARGIN, y, { width, height: 21, ellipsis: true });
  y += 22;

  if (data.ral) {
    const ralText = /^ral\b/i.test(data.ral) ? data.ral : `RAL ${data.ral}`;
    doc
      .fontSize(11)
      .fillColor(COLORS.ink)
      .font("Helvetica-Bold")
      .text(ralText, PW_MARGIN, y, { width, height: 14, ellipsis: true });
    y += 16;
  }

  // Códigos lado a lado (código de barras à esquerda, QR à direita), tal como
  // nos painéis, ocupando o espaço que sobra até ao fundo da etiqueta.
  // Os códigos crescem até ocupar o espaço que sobra (no máximo 92pt, ~32mm)
  // e ficam centrados verticalmente nesse espaço — sem deixar uma faixa em
  // branco no fundo, e o maior possível para a câmara os ler à primeira.
  const available = POWDER_LABEL_HEIGHT - y - PW_MARGIN;
  const qrSize = Math.min(92, available - 4);
  y += Math.max(4, (available - qrSize) / 2);
  const codesGap = 10;
  const barcodeColWidth = width - qrSize - codesGap;
  doc.image(barcodePng, PW_MARGIN, y, { fit: [barcodeColWidth, qrSize], align: "center", valign: "center" });
  doc.image(qrPng, PW_MARGIN + width - qrSize, y, { width: qrSize, height: qrSize });
}

export async function streamPowderLabelPdf(res: Response, data: PowderLabelData, copies = 1) {
  const [barcodePng, qrPng] = await Promise.all([
    generatePowderBarcode(data.codigo),
    generateQrCode(data.codigo),
  ]);

  const doc = new PDFDocument({ margin: PW_MARGIN, autoFirstPage: false });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="etiqueta-po-${sanitizeFilename(data.codigo)}.pdf"`
  );
  doc.pipe(res);

  for (let i = 0; i < copies; i++) {
    doc.addPage({ size: [PRODUCT_LABEL_WIDTH, POWDER_LABEL_HEIGHT] });
    renderPowderLabelPage(doc, data, barcodePng, qrPng);
  }

  doc.end();
}

// ---------------------------------------------------------------------------
// Etiqueta de Pó para Lacagem — 102mm × 70mm (Brother QL-1100)
//
// Etiqueta de expedição: acompanha a caixa de pó quando enviada para a
// lacagem. Campos: código + referência do pó, lacagem de destino, número
// de OS e código de barras da OS.
//
// Dimensões: 102mm × 70mm — ligeiramente menor que a etiqueta de stock de
// pó (90mm de altura). Usar DK-11240 (102×90mm) cortado, ou rolo contínuo
// DK-22243 configurado para 70mm.
// ---------------------------------------------------------------------------

export interface PowderLacagemLabelData {
  /** Código interno do pó (ex.: "PO-2026/042") */
  codigoPo: string;
  /** Referência comercial do pó (ex.: "Interpon D1036 RAL 9005") */
  referenciaPo: string;
  /** Nome da lacagem de destino (ex.: "Lacagem Norte, Lda.") */
  lacagem: string;
  /** Número da OS (ex.: "2026/546") */
  os: string;
  /** Observações opcionais (ex.: "Lote A — 20 kg") */
  observations?: string;
}

const POWDER_LACAGEM_LABEL_HEIGHT = 70 * 2.83465; // ≈ 198.4 pt

function renderPowderLacagemLabelPage(
  doc: PDFKit.PDFDocument,
  data: PowderLacagemLabelData,
  barcodePng: Buffer
) {
  const margin = PW_MARGIN;
  const width = PRODUCT_LABEL_WIDTH - margin * 2;

  // ── Cabeçalho: logótipo + empresa ────────────────────────────────────────
  doc.image(LOGO_PNG, margin, margin, { width: PW_LOGO_SIZE, height: PW_LOGO_SIZE });
  const headerX = margin + PW_LOGO_SIZE + 8;
  const headerWidth = width - PW_LOGO_SIZE - 8;
  doc
    .fontSize(11)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text("MINHO FERRAGENS", headerX, margin + 4, { width: headerWidth, height: 13, ellipsis: true });
  doc
    .fontSize(6.5)
    .fillColor(COLORS.muted)
    .font("Helvetica-Oblique")
    .text("JPDC - MYNHOFERRAGENS, LDA", headerX, margin + 18, { width: headerWidth, height: 9, ellipsis: true });

  let y = margin + PW_LOGO_SIZE + 6;
  doc
    .moveTo(margin, y)
    .lineTo(PRODUCT_LABEL_WIDTH - margin, y)
    .strokeColor(COLORS.border)
    .lineWidth(0.75)
    .stroke();
  y += 7;

  // ── Título da etiqueta ───────────────────────────────────────────────────
  doc
    .fontSize(7.5)
    .fillColor(COLORS.muted)
    .font("Helvetica-Bold")
    .text("ETIQUETA DE PÓ PARA LACAGEM", margin, y, { width, height: 10, ellipsis: true });
  y += 11;

  doc
    .moveTo(margin, y)
    .lineTo(PRODUCT_LABEL_WIDTH - margin, y)
    .strokeColor(COLORS.border)
    .lineWidth(0.5)
    .stroke();
  y += 6;

  // ── Pó: código + referência ──────────────────────────────────────────────
  doc
    .fontSize(7)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text("PÓ", margin, y, { width, height: 9, ellipsis: true });
  y += 9;

  doc
    .fontSize(10)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text(data.codigoPo, margin, y, { width, height: 13, ellipsis: true });
  y += 13;

  doc
    .fontSize(8.5)
    .fillColor(COLORS.ink)
    .font("Helvetica")
    .text(data.referenciaPo, margin, y, { width, height: 11, ellipsis: true });
  y += 12;

  // ── Lacagem de destino ───────────────────────────────────────────────────
  doc
    .fontSize(7)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text("LACAGEM DESTINO", margin, y, { width, height: 9, ellipsis: true });
  y += 9;

  doc
    .fontSize(10)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text(data.lacagem, margin, y, { width, height: 13, ellipsis: true });
  y += 14;

  // ── Observações (opcional) ───────────────────────────────────────────────
  if (data.observations) {
    doc
      .fontSize(7)
      .fillColor(COLORS.muted)
      .font("Helvetica")
      .text("OBS.", margin, y, { width, height: 9, ellipsis: true });
    y += 9;
    doc
      .fontSize(8.5)
      .fillColor(COLORS.ink)
      .font("Helvetica")
      .text(data.observations, margin, y, { width, height: 11, ellipsis: true });
    y += 13;
  }

  // ── OS + código de barras ────────────────────────────────────────────────
  // OS label + número à esquerda; código de barras à direita
  const osSectionWidth = width * 0.42;
  const barcodeWidth = width - osSectionWidth - 8;

  doc
    .fontSize(7)
    .fillColor(COLORS.muted)
    .font("Helvetica")
    .text("ORDEM DE SERVIÇO", margin, y, { width: osSectionWidth, height: 9, ellipsis: true });

  doc
    .fontSize(14)
    .fillColor(COLORS.ink)
    .font("Helvetica-Bold")
    .text(data.os, margin, y + 10, { width: osSectionWidth, height: 18, ellipsis: true });

  // Código de barras da OS — ocupa o espaço restante até ao fim
  const barcodeAvail = POWDER_LACAGEM_LABEL_HEIGHT - y - margin;
  const barcodeH = Math.min(barcodeAvail - 2, 50);
  doc.image(barcodePng, margin + osSectionWidth + 8, y, {
    fit: [barcodeWidth, barcodeH],
    align: "center",
    valign: "center",
  });
}

export async function streamPowderLacagemLabelPdf(
  res: Response,
  data: PowderLacagemLabelData
) {
  const barcodePng = await (async () =>
    bwipjs.toBuffer({
      bcid: "code128",
      text: data.os,
      scale: 3,
      height: 12,
      includetext: true,
      textxalign: "center",
      textsize: 8,
    }))();

  const doc = new PDFDocument({ margin: PW_MARGIN, autoFirstPage: false });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="etiqueta-po-lacagem-${sanitizeFilename(data.os)}.pdf"`
  );
  doc.pipe(res);

  doc.addPage({ size: [PRODUCT_LABEL_WIDTH, POWDER_LACAGEM_LABEL_HEIGHT] });
  renderPowderLacagemLabelPage(doc, data, barcodePng);

  doc.end();
}

// ============================================================================
// Etiqueta do Produto — Painéis, leitura de dados melhorada (pedido do
// utilizador de 2026-10-21: "quero o mesmo género como estava mas que
// melhores a leitura dos dados"). Mesmo desenho da etiqueta anterior
// (logótipo ao centro, linhas "Rótulo: valor", código de barras + QR); muda
// só a forma como os dados são lidos e escritos:
//  - separa pares "Rótulo: valor" escritos na mesma linha com ";" — a OS
//    2026/546 trazia "Enchimento: XPS; Vidro: s/ vidro; Chapa 3mm + 2mm;"
//    e a etiqueta repetia o vidro dentro do enchimento;
//  - valores só com traços ("Vidro: ------") e ";"/"," finais deixam de sair;
//  - medida escrita sempre da mesma forma ("2195X860" -> "2195 x 860");
//  - rótulo em letra normal e valor a negrito, para se ler o valor de relance;
//  - valores compridos passam para uma segunda linha em vez de serem
//    cortados com "…".
// Em teste só para o administrador (feature "etiquetaPainel"); os outros
// continuam a receber a etiqueta anterior (streamProductLabelPdf).
// ============================================================================

function cleanSpecValue(v?: string): string | undefined {
  if (!v) return undefined;
  const s = v.replace(/[;,]\s*$/, "").trim();
  if (!s || /^[-–—_.\s]+$/.test(s)) return undefined;
  return s;
}

/** Como parseSpecLines, mas separa pares "Rótulo: valor" na mesma linha com ";". */
function parseSpecLinesSmart(text: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const rawLine of text.split("\n")) {
    const m = rawLine.match(/^([^:]{1,40}):\s*(.*)$/);
    if (!m) continue;
    const parts = m[2].split(/;\s*(?=[A-Za-zÀ-ÿ/.][^:;]{0,30}:\s)/);
    const key = m[1].trim().toLowerCase();
    const first = cleanSpecValue(parts[0]);
    if (first && !map[key]) map[key] = first;
    for (const extra of parts.slice(1)) {
      const em = extra.match(/^([^:]+):\s*(.*)$/);
      if (!em) continue;
      const k = em[1].trim().toLowerCase();
      const v = cleanSpecValue(em[2]);
      if (v && !map[k]) map[k] = v;
    }
  }
  return map;
}

function splitArticleBlocksSmart(specifications?: string | null): Record<string, string>[] {
  if (!specifications) return [{}];
  const headers = [...specifications.matchAll(/^Artigo \d+\s*—.*$/gm)];
  if (headers.length === 0) return [parseSpecLinesSmart(specifications)];
  return headers.map((h, i) => {
    const start = h.index! + h[0].length;
    const end = i + 1 < headers.length ? headers[i + 1].index! : specifications.length;
    return parseSpecLinesSmart(specifications.slice(start, end));
  });
}

function formatMedida(v: string): string {
  return v.replace(/\s*[xX×*]\s*/g, " x ").trim();
}

const PL2_FONT = 11;
const PL2_EXTRA_LINE = 13; // altura de cada linha a mais quando o valor passa para 2 linhas

/** Quantas linhas (1 ou 2) ocupa um campo, medido com a mesma letra do desenho. */
function fieldLines(m: PDFKit.PDFDocument, f: { label: string | null; value: string }, width: number): number {
  m.font("Helvetica-Bold").fontSize(PL2_FONT);
  const text = f.label ? `${f.label}: ${f.value}` : f.value;
  return m.heightOfString(text, { width }) > m.currentLineHeight(true) * 1.5 ? 2 : 1;
}

function renderProductLabelPageV2(
  doc: PDFKit.PDFDocument,
  fields: { label: string | null; value: string; lines: number }[],
  barcodePng: Buffer,
  siteQrPng: Buffer,
  createdAt: string,
  pageLabel: string | null
) {
  const width = PRODUCT_LABEL_WIDTH - PL_MARGIN * 2;
  const logoX = PL_MARGIN + (width - PL_LOGO_SIZE) / 2;
  doc.image(LOGO_PNG, logoX, PL_MARGIN, { width: PL_LOGO_SIZE, height: PL_LOGO_SIZE });

  let y = PL_MARGIN + PL_LOGO_SIZE + 8;
  doc.fontSize(13).fillColor(COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", PL_MARGIN, y, { width, align: "center" });
  y += PL_TITLE_LINE_HEIGHT;
  doc.fontSize(8).fillColor(COLORS.muted).font("Helvetica-Oblique").text("JPDC - MYNHOFERRAGENS, LDA", PL_MARGIN, y, { width, align: "center" });
  y += PL_SUBTITLE_LINE_HEIGHT;
  if (pageLabel) {
    doc.fontSize(8).fillColor(COLORS.primary).font("Helvetica-Bold").text(pageLabel, PL_MARGIN, y, { width, align: "center" });
    y += PL_PAGE_LABEL_HEIGHT;
  }
  doc.moveTo(PL_MARGIN, y).lineTo(PRODUCT_LABEL_WIDTH - PL_MARGIN, y).strokeColor(COLORS.border).lineWidth(1).stroke();
  y += PL_DIVIDER_GAP;

  for (const f of fields) {
    const h = PL_FIELD_LINE_HEIGHT + (f.lines - 1) * PL2_EXTRA_LINE;
    if (f.label) {
      doc.font("Helvetica").fontSize(PL2_FONT).fillColor(COLORS.ink)
        .text(`${f.label}: `, PL_MARGIN, y, { width, height: h, continued: true });
      doc.font("Helvetica-Bold").fillColor(COLORS.ink).text(f.value, { width, height: h, ellipsis: true });
    } else {
      doc.font("Helvetica-Bold").fontSize(PL2_FONT).fillColor(COLORS.ink).text(f.value, PL_MARGIN, y, { width, height: h, ellipsis: true });
    }
    y += h;
  }

  const qrSize = PL_QR_SIZE;
  const barcodeColWidth = width - qrSize - 10;
  const qrY = y + PL_CODES_TOP_GAP;
  doc.fontSize(8.5).fillColor(COLORS.muted).font("Helvetica").text(formatDate(createdAt), PL_MARGIN, qrY - 14, { width, align: "right" });
  doc.image(barcodePng, PL_MARGIN, qrY, { fit: [barcodeColWidth, qrSize], align: "center" });
  const qr2X = PL_MARGIN + width - qrSize;
  doc.image(siteQrPng, qr2X, qrY, { width: qrSize, height: qrSize });
  doc.fontSize(6.5).fillColor(COLORS.muted).font("Helvetica")
    .text("Minho Ferragens", qr2X, qrY + qrSize + PL_CAPTION_GAP, { width: qrSize, height: PL_CAPTION_HEIGHT, align: "center", ellipsis: true });
}

// ============================================================================
// Catálogo de Etiquetas — "etiquetas_todas.pdf"
//
// Documento A4 retrato com todas as etiquetas do sistema: ficha técnica +
// preview de cada tipo. Inclui ETIQUETA 06 (Chapa Quinada).
// ============================================================================

/** Gera e envia o catálogo completo de etiquetas (todos os tipos). */
export async function streamLabelCatalogPdf(res: Response): Promise<void> {
  // Pré-gerar barcode de exemplo e QR para usar nos previews
  const [sampleBarcodePng, siteQrPng] = await Promise.all([
    generateBarcode("2026/999"),
    generateQrCode(SITE_QR_URL),
  ]);

  const CAT_COLORS = {
    primary: "#2f5ce0",
    orange: "#e07a2f",
    ink: "#161b2c",
    muted: "#667085",
    border: "#dde1ec",
    bg: "#f7f8fc",
    white: "#ffffff",
  };

  const PAGE_W = 595.28; // A4 pt
  const PAGE_H = 841.89;
  const MARGIN = 48;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  const TOP_BAR_H = 36;
  const LEFT_BAR_W = 6;
  const TOTAL = 8; // número total de etiquetas

  const doc = new PDFDocument({
    size: "A4",
    layout: "portrait",
    margin: 0,
    bufferPages: true,
  });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Disposition", 'attachment; filename="etiquetas_todas.pdf"');
  doc.pipe(res);

  // ---- helpers de layout ----

  function drawPageChrome(pageNum: number) {
    // Barra azul no topo
    doc.rect(0, 0, PAGE_W, TOP_BAR_H).fill(CAT_COLORS.primary);
    doc
      .fontSize(11)
      .fillColor(CAT_COLORS.white)
      .font("Helvetica-Bold")
      .text("MINHO FERRAGENS  ·  Gestão de Produção", MARGIN, 11, {
        width: CONTENT_W - 80,
        lineBreak: false,
      });
    doc
      .fontSize(9)
      .fillColor(CAT_COLORS.white)
      .font("Helvetica")
      .text(`${pageNum} / ${TOTAL * 2}`, PAGE_W - MARGIN - 60, 13, {
        width: 60,
        align: "right",
        lineBreak: false,
      });

    // Barra lateral esquerda azul + acento laranja
    doc.rect(0, TOP_BAR_H, LEFT_BAR_W, PAGE_H - TOP_BAR_H).fill(CAT_COLORS.primary);
    doc.rect(LEFT_BAR_W, TOP_BAR_H, 3, PAGE_H - TOP_BAR_H).fill(CAT_COLORS.orange);
  }

  function fichaPage(
    pageNum: number,
    num: string,
    nome: string,
    dimensoes: string,
    impressora: string,
    rolo: string,
    campos: string[],
    nota?: string
  ) {
    doc.addPage();
    drawPageChrome(pageNum);

    const x0 = MARGIN + LEFT_BAR_W + 3;
    let y = TOP_BAR_H + 32;

    // Número da etiqueta em grande
    doc.fontSize(9).fillColor(CAT_COLORS.muted).font("Helvetica").text("TIPO", x0, y);
    y += 14;
    doc
      .fontSize(28)
      .fillColor(CAT_COLORS.primary)
      .font("Helvetica-Bold")
      .text(num, x0, y);
    y += 36;

    // Nome
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text(nome, x0, y, {
      width: CONTENT_W - 20,
    });
    y += 26;

    // Separador
    doc
      .moveTo(x0, y)
      .lineTo(PAGE_W - MARGIN, y)
      .strokeColor(CAT_COLORS.border)
      .lineWidth(1)
      .stroke();
    y += 16;

    // Pills: dimensões, impressora, rolo
    function pill(label: string, value: string, px: number, py: number): number {
      const pillW = 170;
      doc.roundedRect(px, py, pillW, 22, 5).fill(CAT_COLORS.bg);
      doc.fontSize(7.5).fillColor(CAT_COLORS.muted).font("Helvetica").text(label, px + 8, py + 4, {
        width: pillW - 12,
        lineBreak: false,
      });
      doc
        .fontSize(8.5)
        .fillColor(CAT_COLORS.ink)
        .font("Helvetica-Bold")
        .text(value, px + 8, py + 12, { width: pillW - 12, lineBreak: false });
      return pillW + 10;
    }

    let px = x0;
    px += pill("Dimensões", dimensoes, px, y);
    px += pill("Impressora", impressora, px, y);
    pill("Rolo / Papel", rolo, px, y);
    y += 36;

    // Campos da etiqueta
    doc.fontSize(9).fillColor(CAT_COLORS.muted).font("Helvetica").text("CAMPOS DA ETIQUETA", x0, y);
    y += 14;
    for (const campo of campos) {
      doc
        .rect(x0, y, 6, 6)
        .fill(CAT_COLORS.orange);
      doc
        .fontSize(9.5)
        .fillColor(CAT_COLORS.ink)
        .font("Helvetica")
        .text(campo, x0 + 12, y - 1, { lineBreak: false });
      y += 16;
    }
    y += 8;

    // Nota
    if (nota) {
      doc
        .rect(x0, y, CONTENT_W - 20, 1)
        .fill(CAT_COLORS.border);
      y += 10;
      doc
        .fontSize(8.5)
        .fillColor(CAT_COLORS.muted)
        .font("Helvetica-Oblique")
        .text(`ℹ️  ${nota}`, x0, y, { width: CONTENT_W - 20 });
    }
  }

  function previewPage(pageNum: number, drawFn: () => void) {
    doc.addPage();
    drawPageChrome(pageNum);
    // Fundo cinza para a área de preview
    const pY = TOP_BAR_H + 32;
    const pX = MARGIN + LEFT_BAR_W + 3;
    const pW = CONTENT_W - 20;
    const pH = PAGE_H - pY - MARGIN;
    doc.rect(pX - 8, pY - 8, pW + 16, pH + 8).fill(CAT_COLORS.bg);
    doc
      .fontSize(8)
      .fillColor(CAT_COLORS.muted)
      .font("Helvetica")
      .text("PREVIEW DA ETIQUETA  (escala ilustrativa)", pX, pY - 6, {
        width: pW,
        align: "center",
      });
    drawFn();
  }

  // ---- ETIQUETA 01: Código de Barras ----
  fichaPage(1, "ETIQUETA 01", "Etiqueta de Código de Barras",
    "90mm × fixo 55mm", "Impressora genérica", "Rolo Autocolante",
    ["Ordem de Serviço (OS)", "Produto", "Acabamento", "Código de barras (Code128)"],
  );

  previewPage(2, () => {
    // Etiqueta 01 — Código de Barras: 90mm × 55mm escalado para preencher a área
    const pAreaY = TOP_BAR_H + 32;
    const pAreaH = PAGE_H - pAreaY - MARGIN;
    const pAreaX = MARGIN + LEFT_BAR_W + 3;
    const pW = CONTENT_W - 20;
    // Escala: target ~60% da altura disponível
    const TARGET_H = pAreaH * 0.60;
    const SCALE = TARGET_H / 55; // 55mm de altura base
    const LW = Math.min(90 * SCALE, pW * 0.90);
    const LH = 55 * (LW / (90 * SCALE)) * SCALE;
    const lx = pAreaX + (pW - LW) / 2;
    const ly = pAreaY + (pAreaH - LH) / 2;
    // Sombra
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    // Etiqueta
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 18;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // OS em grande
    doc.fontSize(14).fillColor(CAT_COLORS.muted).font("Helvetica").text("ORDEM DE SERVIÇO", ix, iy, { width: iW });
    iy += 20;
    doc.fontSize(34).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("2026/999", ix, iy, { width: iW });
    iy += 46;
    // Produto + Acabamento
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 14;
    doc.fontSize(13).fillColor(CAT_COLORS.muted).font("Helvetica").text("Produto:", ix, iy, { width: 90, lineBreak: false });
    doc.fontSize(14).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("Painel Alumínio", ix + 92, iy, { width: iW - 92, lineBreak: false });
    iy += 22;
    doc.fontSize(13).fillColor(CAT_COLORS.muted).font("Helvetica").text("Acabamento:", ix, iy, { width: 100, lineBreak: false });
    doc.fontSize(14).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("Lacado Branco", ix + 102, iy, { width: iW - 102, lineBreak: false });
    iy += 28;
    // Código de barras centrado
    const bW = Math.min(iW * 0.85, 260);
    doc.image(sampleBarcodePng, ix + (iW - bW) / 2, iy, { width: bW, height: 68 });
  });

  // ---- ETIQUETA 02: Produto (Painéis) ----
  fichaPage(3, "ETIQUETA 02", "Etiqueta do Produto (Painéis)",
    "102mm × dinâmica", "Brother QL-1100", "DK-22243 (102mm cont.)",
    ["Modelo / Referência", "Acabamento", "Enchimento", "Vidro", "Medida", "Quantidade", "Código de barras + QR"],
  );

  previewPage(4, () => {
    // Etiqueta 02 — Produto (Painéis): 102mm × dinâmica, escala aumentada
    const pAreaY2 = TOP_BAR_H + 32;
    const pAreaH2 = PAGE_H - pAreaY2 - MARGIN;
    const pAreaX2 = MARGIN + LEFT_BAR_W + 3;
    const pW2 = CONTENT_W - 20;
    // Largura máxima disponível na área de preview
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW2 * 0.90);
    const LH = 420;
    const lx = pAreaX2 + (pW2 - LW) / 2;
    const ly = pAreaY2 + (pAreaH2 - LH) / 2;
    // Sombra
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 20;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Logo + nome
    const logoS = 52;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 10;
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 22;
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text("JPDC - MYNHOFERRAGENS, LDA", ix, iy, { width: iW, align: "center" });
    iy += 18;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 16;
    // Campos
    for (const [l, v] of [["Modelo", "PVC 70"], ["Acabamento", "Branco RAL9016"], ["Enchimento", "Poliuretano"], ["Vidro", "4+4 Laminado"], ["Medida", "1200×600 mm"], ["Quantidade", "3 un."]]) {
      doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text(`${l}: `, ix, iy, { continued: true, lineBreak: false });
      doc.fontSize(11).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text(v, { lineBreak: false });
      iy += 18;
    }
    iy += 14;
    // Barcode + QR
    const bW = iW - 52;
    doc.image(sampleBarcodePng, ix, iy, { width: bW, height: 44 });
    doc.image(siteQrPng, ix + iW - 48, iy, { width: 48, height: 48 });
  });

  // ---- ETIQUETA 03: Produto v2 (admin) ----
  fichaPage(5, "ETIQUETA 03", "Etiqueta do Produto v2 (Painéis)",
    "102mm × dinâmica", "Brother QL-1100", "DK-22243 (102mm cont.)",
    ["Modelo / Referência", "Acabamento", "Enchimento", "Vidro", "Medida", "Quantidade", "Código de barras + QR"],
    "EM TESTE — disponível apenas para administradores. Formato com rótulo + valor em negrito."
  );

  previewPage(6, () => {
    // Etiqueta 03 — Produto v2 (admin): 102mm dinâmica, estilo rótulo+valor bold
    const pAreaY2 = TOP_BAR_H + 32; const pAreaH2 = PAGE_H - pAreaY2 - MARGIN;
    const pAreaX3 = MARGIN + LEFT_BAR_W + 3; const pW3 = CONTENT_W - 20;
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW3 * 0.90);
    const LH = 440;
    const lx = pAreaX3 + (pW3 - LW) / 2;
    const ly = pAreaY2 + (pAreaH2 - LH) / 2;
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 20;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Cabeçalho
    const logoS = 52;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 10;
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 22;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 16;
    // Campos estilo rótulo em cima, valor em baixo bold
    for (const [l, v] of [["Modelo", "PVC 70"], ["Acabamento", "Branco RAL9016"], ["Enchimento", "Poliuretano"], ["Medida", "1200×600 mm"], ["Quantidade", "3 un."]]) {
      doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text(l, ix, iy, { width: iW });
      iy += 15;
      doc.fontSize(14).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text(v, ix, iy, { width: iW });
      iy += 20;
    }
    iy += 8;
    // Barcode + QR
    const bW3 = iW - 52;
    doc.image(sampleBarcodePng, ix, iy, { width: bW3, height: 44 });
    doc.image(siteQrPng, ix + iW - 48, iy, { width: 48, height: 48 });
  });

  // ---- ETIQUETA 04: Mosquiteira ----
  fichaPage(7, "ETIQUETA 04", "Etiqueta de Mosquiteira",
    "102mm × 90mm", "Brother QL-1100", "DK-11240 (102×90mm)",
    ["Acabamento", "Dimensões", "Quantidade", "Código de barras (Code128)"],
  );

  previewPage(8, () => {
    // Etiqueta 04 — Mosquiteira: 102mm × 90mm escalado para preencher a área
    const pAreaY4 = TOP_BAR_H + 32; const pAreaH4 = PAGE_H - pAreaY4 - MARGIN;
    const pAreaX4 = MARGIN + LEFT_BAR_W + 3; const pW4 = CONTENT_W - 20;
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW4 * 0.90);
    const LH = (90 / 102) * LW;
    const lx = pAreaX4 + (pW4 - LW) / 2;
    const ly = pAreaY4 + (pAreaH4 - LH) / 2;
    // Sombra
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 20;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Logo + nome
    const logoS = 48;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 10;
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 22;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 14;
    // Campos
    for (const [l, v] of [["Acabamento", "Branco"], ["Dimensões", "900×1200 mm"], ["Quantidade", "2 un."]]) {
      doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text(l, ix, iy, { width: iW });
      iy += 15;
      doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text(v, ix, iy, { width: iW });
      iy += 22;
    }
    iy += 8;
    // Barcode centrado
    const bW4 = Math.min(iW * 0.75, 220);
    doc.image(sampleBarcodePng, ix + (iW - bW4) / 2, iy, { width: bW4, height: 48 });
  });

  // ---- ETIQUETA 05: Pó (Tinta em Pó) ----
  fichaPage(9, "ETIQUETA 05", "Etiqueta de Pó (Tinta em Pó)",
    "102mm × 90mm", "Brother QL-1100", "DK-11240 (102×90mm)",
    ["Código", "Referência", "Marca", "Quantidade", "Código de barras (Code128)"],
  );

  previewPage(10, () => {
    // Etiqueta 05 — Pó (Tinta em Pó): 102mm × 90mm escalado
    const pAreaY5 = TOP_BAR_H + 32; const pAreaH5 = PAGE_H - pAreaY5 - MARGIN;
    const pAreaX5 = MARGIN + LEFT_BAR_W + 3; const pW5 = CONTENT_W - 20;
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW5 * 0.90);
    const LH = (90 / 102) * LW;
    const lx = pAreaX5 + (pW5 - LW) / 2;
    const ly = pAreaY5 + (pAreaH5 - LH) / 2;
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 20;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Logo + nome
    const logoS = 44;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 10;
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 22;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 14;
    // Campos: rótulo em cima, valor bold
    for (const [l, v] of [["Código", "RAL9016"], ["Referência", "Branco Puro"], ["Marca", "Tiger"], ["Quantidade", "5 kg"]]) {
      doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text(l, ix, iy, { width: iW });
      iy += 15;
      doc.fontSize(15).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text(v, ix, iy, { width: iW });
      iy += 20;
    }
    iy += 6;
    // Barcode centrado
    const bW5 = Math.min(iW * 0.75, 220);
    doc.image(sampleBarcodePng, ix + (iW - bW5) / 2, iy, { width: bW5, height: 44 });
  });

  // ---- ETIQUETA 06: Pó para Lacagem ----
  fichaPage(11, "ETIQUETA 06", "Etiqueta de Pó para Lacagem",
    "102mm × 70mm", "Brother QL-1100", "DK-11240 (102×70mm)",
    [
      "Código do pó",
      "Referência do pó (marca + ref. + RAL)",
      "Lacagem destino",
      "Observações (opcional)",
      "Ordem de Serviço (OS)",
      "Código de barras (Code128)",
    ],
    "Impressa automaticamente ao registar a saída do pó para a lacagem. A saída de stock é registada no momento da impressão."
  );

  previewPage(12, () => {
    // Etiqueta 06 — Pó para Lacagem: 102mm × 70mm escalado
    const pAreaY6 = TOP_BAR_H + 32; const pAreaH6 = PAGE_H - pAreaY6 - MARGIN;
    const pAreaX6 = MARGIN + LEFT_BAR_W + 3; const pW6 = CONTENT_W - 20;
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW6 * 0.90);
    const LH = (70 / 102) * LW;
    const lx = pAreaX6 + (pW6 - LW) / 2;
    const ly = pAreaY6 + (pAreaH6 - LH) / 2;
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 18;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Cabeçalho com logo
    const logoS = 36;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 8;
    doc.fontSize(14).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 18;
    doc.fontSize(10).fillColor(CAT_COLORS.muted).font("Helvetica").text("ETIQUETA DE PÓ PARA LACAGEM", ix, iy, { width: iW, align: "center" });
    iy += 14;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 10;
    // Pó: código + referência
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text("PÓ", ix, iy, { width: iW });
    iy += 15;
    doc.fontSize(20).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("RAL9016", ix, iy, { width: iW });
    iy += 26;
    doc.fontSize(13).fillColor(CAT_COLORS.ink).font("Helvetica").text("Tiger Branco Puro RAL 9016", ix, iy, { width: iW });
    iy += 18;
    // Lacagem destino
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text("LACAGEM DESTINO", ix, iy, { width: iW });
    iy += 15;
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("Lacagem Exemplo, Lda.", ix, iy, { width: iW });
    iy += 22;
    // OS à esquerda + barcode à direita
    const osW6 = iW * 0.38;
    doc.fontSize(10).fillColor(CAT_COLORS.muted).font("Helvetica").text("ORDEM DE SERVIÇO", ix, iy, { width: osW6 });
    doc.fontSize(18).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("2026/546", ix, iy + 14, { width: osW6 });
    doc.image(sampleBarcodePng, ix + osW6 + 10, iy, { width: iW - osW6 - 10, height: 44 });
  });

  // ---- ETIQUETA 07: Chapa Quinada ----
  fichaPage(13, "ETIQUETA 07", "Etiqueta de Chapa Quinada",
    "102mm × dinâmica", "Brother QL-1100", "DK-22243 (102mm cont.)",
    [
      "Ordem de Serviço (OS)",
      "Referência + Nome (do lote)",
      "Acabamento",
      "V/Ref. (referência do vidro)",
      "Indicador de lote  (ex.: LOTE 1/3)",
      "Código de barras + QR",
    ],
    "Uma etiqueta por lote — o número de lotes é escolhido pelo utilizador ao imprimir."
  );

  previewPage(14, () => {
    // Etiqueta 07 — Chapa Quinada: 102mm × dinâmica com lote em destaque (escalado)
    const pAreaY7 = TOP_BAR_H + 32; const pAreaH7 = PAGE_H - pAreaY7 - MARGIN;
    const pAreaX7 = MARGIN + LEFT_BAR_W + 3; const pW7 = CONTENT_W - 20;
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW7 * 0.90);
    const LH = 460;
    const lx = pAreaX7 + (pW7 - LW) / 2;
    const ly = pAreaY7 + (pAreaH7 - LH) / 2;
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 20;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Logo + nome
    const logoS = 48;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 10;
    doc.fontSize(16).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 20;
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica-Oblique").text("JPDC - MYNHOFERRAGENS, LDA", ix, iy, { width: iW, align: "center" });
    iy += 18;
    // Badge de lote com fundo azul
    const badgeW = 140;
    const badgeH = 34;
    const badgeX = ix + (iW - badgeW) / 2;
    doc.roundedRect(badgeX, iy, badgeW, badgeH, 6).fill(CAT_COLORS.primary);
    doc.fontSize(18).fillColor(CAT_COLORS.white).font("Helvetica-Bold").text("LOTE 1/2", badgeX, iy + 8, { width: badgeW, align: "center" });
    iy += badgeH + 14;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 14;
    // Campos
    for (const [l, v] of [
      ["Ordem de Serviço", "2026/999"],
      ["Referência", "REF-001 — Chapa 2mm"],
      ["Acabamento", "Lacado Cinza RAL7016"],
      ["V/Ref.", "CLR-4mm"],
    ]) {
      doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text(l, ix, iy, { width: iW });
      iy += 15;
      doc.fontSize(14).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text(v, ix, iy, { width: iW, ellipsis: true });
      iy += 20;
    }
    iy += 8;
    // Barcode + QR
    const bW7 = iW - 52;
    doc.image(sampleBarcodePng, ix, iy, { width: bW7, height: 44 });
    doc.image(siteQrPng, ix + iW - 48, iy, { width: 48, height: 48 });
  });

  // ---- ETIQUETA 08: Acessórios ----
  fichaPage(15, "ETIQUETA 08", "Etiqueta de Acessórios",
    "102mm × 70mm", "Brother QL-1100", "DK-11240 (102×70mm)",
    [
      "Ordem de Serviço (OS)",
      "Referência do acessório",
      "Descrição / Nome",
      "Quantidade",
      "Código de barras (Code128)",
    ],
    "Usada para identificar acessórios e pequenos componentes associados a uma OS."
  );

  previewPage(16, () => {
    // Etiqueta 08 — Acessórios: 102mm × 70mm escalado
    const pAreaY8 = TOP_BAR_H + 32; const pAreaH8 = PAGE_H - pAreaY8 - MARGIN;
    const pAreaX8 = MARGIN + LEFT_BAR_W + 3; const pW8 = CONTENT_W - 20;
    const LW = Math.min(PRODUCT_LABEL_WIDTH * 1.6, pW8 * 0.90);
    const LH = (70 / 102) * LW;
    const lx = pAreaX8 + (pW8 - LW) / 2;
    const ly = pAreaY8 + (pAreaH8 - LH) / 2;
    doc.rect(lx + 5, ly + 5, LW, LH).fill("#d0d5e8");
    doc.rect(lx, ly, LW, LH).fill(CAT_COLORS.white);
    doc.rect(lx, ly, LW, LH).strokeColor(CAT_COLORS.border).lineWidth(1.5).stroke();
    const PAD = 18;
    const iW = LW - PAD * 2;
    const ix = lx + PAD;
    let iy = ly + PAD;
    // Cabeçalho
    const logoS = 36;
    doc.image(LOGO_PNG, ix + (iW - logoS) / 2, iy, { width: logoS, height: logoS });
    iy += logoS + 8;
    doc.fontSize(14).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("MINHO FERRAGENS", ix, iy, { width: iW, align: "center" });
    iy += 18;
    doc.fontSize(10).fillColor(CAT_COLORS.muted).font("Helvetica").text("ETIQUETA DE ACESSÓRIOS", ix, iy, { width: iW, align: "center" });
    iy += 14;
    doc.moveTo(ix, iy).lineTo(ix + iW, iy).strokeColor(CAT_COLORS.border).lineWidth(0.8).stroke();
    iy += 10;
    // OS
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text("ORDEM DE SERVIÇO", ix, iy, { width: iW });
    iy += 15;
    doc.fontSize(20).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("2026/546", ix, iy, { width: iW });
    iy += 26;
    // Referência + descrição
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text("REFERÊNCIA", ix, iy, { width: iW });
    iy += 15;
    doc.fontSize(20).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("FEC-123", ix, iy, { width: iW });
    iy += 26;
    doc.fontSize(13).fillColor(CAT_COLORS.ink).font("Helvetica").text("Fecho de Cremona 3 pontos", ix, iy, { width: iW });
    iy += 18;
    // Quantidade à esquerda + barcode à direita
    const qW8 = iW * 0.38;
    doc.fontSize(11).fillColor(CAT_COLORS.muted).font("Helvetica").text("QUANTIDADE", ix, iy, { width: qW8 });
    doc.fontSize(18).fillColor(CAT_COLORS.ink).font("Helvetica-Bold").text("6 un.", ix, iy + 14, { width: qW8 });
    doc.image(sampleBarcodePng, ix + qW8 + 10, iy, { width: iW - qW8 - 10, height: 44 });
  });

  doc.end();
}

export async function streamPanelLabelPdfV2(res: Response, data: LabelOrderData) {
  const [barcodePng, siteQrPng] = await Promise.all([generateBarcode(data.externalId), generateQrCode(SITE_QR_URL)]);
  const blocks = splitArticleBlocksSmart(data.specifications);
  const referencia = cleanSpecValue(extractSharedReferencia(data.specifications));
  const width = PRODUCT_LABEL_WIDTH - PL_MARGIN * 2;
  // Documento à parte só para medir o texto (o pdfkit precisa de uma página
  // para medir); a letra é a mesma, por isso a medida bate certo com o desenho.
  const measurer = new PDFDocument({ size: [PRODUCT_LABEL_WIDTH, 2000], margin: 0 });

  const doc = new PDFDocument({ margin: PL_MARGIN, autoFirstPage: false });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Disposition", `attachment; filename="etiqueta-produto-${sanitizeFilename(data.externalId)}.pdf"`);
  doc.pipe(res);

  blocks.forEach((block, i) => {
    const specs = { ...block };
    for (const k of ["medida", "dimensões", "dimensoes"]) if (specs[k]) specs[k] = formatMedida(specs[k]);
    const fields = buildProductLabelFieldsForBlock(specs, referencia, data.externalId).map((f) => ({
      ...f,
      lines: fieldLines(measurer, f, width),
    }));
    const pageLabel = blocks.length > 1 ? `Artigo ${i + 1} de ${blocks.length}` : null;
    const extra = fields.reduce((s, f) => s + (f.lines - 1) * PL2_EXTRA_LINE, 0);
    const pageHeight = productLabelPageHeight(fields.length, !!pageLabel) + extra;
    const count = unitCountFromSpecs(block);
    for (let u = 0; u < count; u++) {
      doc.addPage({ size: [PRODUCT_LABEL_WIDTH, pageHeight] });
      renderProductLabelPageV2(doc, fields, barcodePng, siteQrPng, data.createdAt, pageLabel);
    }
  });

  doc.end();
}
