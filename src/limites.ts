/**
 * Clasifica el error de un modelo: `true` si se resuelve esperando (límite de uso, 429, saturación o fallo pasajero
 * del proveedor). El scheduler lo trata como espera durable y no como fallo (REQUISITOS.md, requisito 8).
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";

/** Límites de plan que pi-ai no reintenta porque duran horas, pero que igual terminan: también son esperas. */
const LIMITE_DE_PLAN = /usage.?limit|subscription_sharing_usage_limit_exceeded|(?<![a-z0-9])429(?![a-z0-9])/i;
/** Agotamiento de saldo o facturación: no se resuelve esperando. */
const SIN_SALDO = /insufficient_quota|out of budget|quota exceeded|billing|available balance/i;

/** `true` si el error se resuelve esperando: límite de uso, 429, saturación o fallo pasajero del proveedor. */
export function esLimiteDeUso(detalle: string): boolean {
	if (SIN_SALDO.test(detalle)) return false;
	const mensaje = { role: "assistant", content: [], stopReason: "error", errorMessage: detalle } as unknown as AssistantMessage;
	return LIMITE_DE_PLAN.test(detalle) || isRetryableAssistantError(mensaje);
}
