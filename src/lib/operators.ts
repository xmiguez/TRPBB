import operators from "@/data/line-operators.json";

/**
 * Nombre comercial de la línea según el número publicado en
 * https://pordondevalamicro.wordpress.com/recorridos-micros-licitadas/
 * Las líneas 201, 302, 304 y 401–421 no están en ese menú: Santa Juana,
 * Sotral, Expresos del Carbón y Transportes Tomé.
 */
const BY_PREFIX = operators as Record<string, string>;

export function operatorForLine(code: string): string {
  const upper = code.trim().toUpperCase();
  if (upper.startsWith("B")) return BY_PREFIX.B ?? "Red Regional";

  const digits = upper.match(/^\d+/)?.[0] ?? "";
  for (let length = digits.length; length >= 2; length -= 1) {
    const name = BY_PREFIX[digits.slice(0, length)];
    if (name) return name;
  }

  return "Red Regional";
}
