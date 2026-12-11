import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthenticatedUser } from "../middleware/auth";

// ============================================================================
// Acesso comercial/cliente (2026-12-11) — ver regras em routes/clients.ts.
// Partilhado com as Ordens de Serviço: um utilizador identificado como
// comercial (com nomes de comercial atribuídos) só abre as OS dos seus
// clientes; ADMINISTRADOR e utilizadores da produção mantêm o acesso atual.
// ============================================================================

export const ASSIGN_KEY = "clientes.comerciais";

export const normName = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Lê o mapa de atribuições, descartando "*" e nomes atribuídos a mais de um utilizador. */
async function readAssignments(): Promise<Map<string, string[]>> {
  const row = await prisma.appSetting.findUnique({ where: { key: ASSIGN_KEY } });
  const raw = (row?.value ?? {}) as Record<string, unknown>;
  const map = new Map<string, string[]>();
  const owners = new Map<string, number>();
  for (const [uid, v] of Object.entries(raw)) {
    if (!Array.isArray(v)) continue;
    const names = [...new Set(v.filter((x): x is string => typeof x === "string").map(normName))].filter((n) => n && n !== "*");
    map.set(uid, names);
    for (const n of names) owners.set(n, (owners.get(n) ?? 0) + 1);
  }
  for (const [uid, names] of map) map.set(uid, names.filter((n) => owners.get(n) === 1));
  return map;
}

async function assignedNames(user: AuthenticatedUser): Promise<string[] | "ALL"> {
  if (user.role === "ADMINISTRADOR") return "ALL";
  const assignments = await readAssignments();
  const explicit = assignments.get(user.id);
  if (explicit) return explicit;
  // correspondência automática pelo nome, só se for inequívoca
  const mine = normName(user.name);
  if (!mine) return [];
  for (const [uid, names] of assignments) if (uid !== user.id && names.includes(mine)) return [];
  const users = await prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } });
  if (users.some((u) => u.id !== user.id && normName(u.name) === mine)) return [];
  if (!users.some((u) => u.id === user.id)) return []; // utilizador inativo/removido
  return [mine];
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
export async function scopedClient(user: AuthenticatedUser | undefined, id: string) {
  const scope = await clientScope(user);
  return prisma.client.findFirst({ where: { AND: [{ id }, scope] } });
}


/**
 * Filtro de OS para o utilizador: null = sem restrição (administrador ou
 * utilizador que não é comercial); caso contrário, só OS dos seus clientes.
 */
export async function serviceOrderScope(user: AuthenticatedUser | undefined): Promise<Prisma.ServiceOrderWhereInput | null> {
  if (!user) return { id: "__none__" };
  const names = await assignedNames(user);
  if (names === "ALL" || names.length === 0) return null;
  return { client: await clientScope(user) };
}
