import type { NextFunction, Request, Response } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthenticatedUser } from "../middleware/auth";

// ============================================================================
// Carteira comercial (2026-12-11) — regra explícita por utilizador.
//
//  - ADMINISTRADOR: todos os clientes e todas as OS.
//  - Utilizador marcado como COMERCIAL pelo administrador (entrada em
//    app_settings "clientes.comerciais"; serve para comerciais e para
//    supervisores com responsabilidades comerciais): só os clientes da sua
//    carteira e só as OS desses clientes, em todos os endpoints de OS; os
//    módulos de produção que agregam OS de todos os clientes ficam vedados.
//  - Restantes utilizadores (produção): sem acesso à carteira de clientes;
//    mantêm exatamente as permissões de produção atuais sobre as OS.
//
// Carteira de um comercial = nomes de comercial (campo client.comercial do
// Goldylocks) atribuídos pelo administrador. Se a lista estiver vazia, usa-se
// provisoriamente o nome do utilizador, só quando a correspondência é
// inequívoca (nenhum outro utilizador ativo com o mesmo nome e nome não
// atribuído a outra pessoa). Um nome atribuído a mais de um utilizador não
// conta para nenhum. "*" nunca é aceite. Sem correspondência: carteira vazia.
// ============================================================================

export const ASSIGN_KEY = "clientes.comerciais";

export const normName = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

export type Portfolio =
  | { kind: "ALL" }
  | { kind: "COMERCIAL"; names: string[]; source: "atribuicao" | "nome" | "sem-correspondencia" }
  | { kind: "NONE" };

/** Mapa de atribuições: utilizador marcado como comercial -> nomes (sem "*" nem nomes repetidos entre pessoas). */
export async function readAssignments(): Promise<Map<string, string[]>> {
  const row = await prisma.appSetting.findUnique({ where: { key: ASSIGN_KEY } });
  const raw = (row?.value ?? {}) as Record<string, unknown>;
  const map = new Map<string, string[]>();
  const owners = new Map<string, number>();
  for (const [uid, v] of Object.entries(raw)) {
    if (!Array.isArray(v)) continue;
    const names = [...new Set(v.filter((x): x is string => typeof x === "string").map(normName))].filter((n) => n && !n.includes("*"));
    map.set(uid, names);
    for (const n of names) owners.set(n, (owners.get(n) ?? 0) + 1);
  }
  for (const [uid, names] of map) map.set(uid, names.filter((n) => owners.get(n) === 1));
  return map;
}

/** Resolve a carteira (usado também pelo ecrã de atribuições). */
export function resolvePortfolio(
  user: { id: string; name: string; role: string },
  assignments: Map<string, string[]>,
  activeUsers: { id: string; name: string }[]
): Portfolio {
  if (user.role === "ADMINISTRADOR") return { kind: "ALL" };
  const explicit = assignments.get(user.id);
  if (!explicit) return { kind: "NONE" };
  if (explicit.length) return { kind: "COMERCIAL", names: explicit, source: "atribuicao" };
  const mine = normName(user.name);
  const takenByOther = [...assignments].some(([uid, names]) => uid !== user.id && names.includes(mine));
  const sameName = activeUsers.some((u) => u.id !== user.id && normName(u.name) === mine);
  const active = activeUsers.some((u) => u.id === user.id);
  if (!mine || takenByOther || sameName || !active) return { kind: "COMERCIAL", names: [], source: "sem-correspondencia" };
  return { kind: "COMERCIAL", names: [mine], source: "nome" };
}

export async function getPortfolio(user: AuthenticatedUser | undefined): Promise<Portfolio> {
  if (!user) return { kind: "NONE" };
  if (user.role === "ADMINISTRADOR") return { kind: "ALL" };
  const assignments = await readAssignments();
  if (!assignments.has(user.id)) return { kind: "NONE" };
  const activeUsers = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } });
  return resolvePortfolio(user, assignments, activeUsers);
}

async function scopeFromNames(names: string[]): Promise<Prisma.ClientWhereInput> {
  if (!names.length) return { id: "__none__" };
  const rows = await prisma.client.findMany({ where: { comercial: { not: null } }, select: { comercial: true }, distinct: ["comercial"] });
  const raw = rows.map((r) => r.comercial as string).filter((c) => names.includes(normName(c)));
  return raw.length ? { comercial: { in: raw } } : { id: "__none__" };
}

/** Clientes da carteira ({} = todos; sem carteira = nenhum). */
export async function clientScope(user: AuthenticatedUser | undefined): Promise<Prisma.ClientWhereInput> {
  const p = await getPortfolio(user);
  if (p.kind === "ALL") return {};
  if (p.kind === "NONE") return { id: "__none__" };
  return scopeFromNames(p.names);
}

/** Cliente pelo id, apenas se pertencer à carteira do utilizador. */
export async function scopedClient(user: AuthenticatedUser | undefined, id: string) {
  const scope = await clientScope(user);
  return prisma.client.findFirst({ where: { AND: [{ id }, scope] } });
}

/**
 * Filtro de OS: null = permissões de produção atuais (administrador ou
 * utilizador não comercial); comercial = só OS dos clientes da carteira.
 */
export async function serviceOrderScope(user: AuthenticatedUser | undefined): Promise<Prisma.ServiceOrderWhereInput | null> {
  if (!user) return { id: "__none__" };
  const p = await getPortfolio(user);
  if (p.kind !== "COMERCIAL") return null;
  return { client: await scopeFromNames(p.names) };
}

/** Middleware: veda a comerciais rotas que expõem OS de todos os clientes. Usar depois de requireAuth. */
export function denyPortfolioUsers(req: Request, res: Response, next: NextFunction) {
  getPortfolio(req.user)
    .then((p) => {
      if (p.kind === "COMERCIAL") {
        return res.status(403).json({ error: "Acesso restrito à carteira comercial: esta área inclui OS de outros clientes." });
      }
      next();
    })
    .catch(next);
}
