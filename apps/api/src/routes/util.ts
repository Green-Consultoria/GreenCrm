import type { FastifyRequest } from "fastify";
import { toInt } from "@green/domain";

export const body = (request: FastifyRequest): Record<string, unknown> => (request.body && typeof request.body === "object" ? (request.body as Record<string, unknown>) : {});
export const query = (request: FastifyRequest) => request.query as Record<string, unknown>;
export const param = (request: FastifyRequest, name = "id") => toInt((request.params as Record<string, string>)[name]);
export const saved = (id: number, message: string, extra: Record<string, unknown> = {}) => ({ success: true, id, message, ...extra });
export const done = (message: string, extra: Record<string, unknown> = {}) => ({ success: true, message, ...extra });
