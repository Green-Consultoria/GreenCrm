import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { BusinessError, imports, type Database } from "@green/db";
import { param } from "./util";

export const IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/** R030–R033. Como no PHP, basta ser da equipe. */
export async function importRoutes(app: FastifyInstance, db: Database) {
  await app.register(multipart, { limits: { fileSize: IMPORT_MAX_BYTES, files: 1, fields: 0 } });

  app.post("/imports/preview", async (request) => {
    const file = request.isMultipart() ? await request.file() : undefined;
    if (!file) throw new BusinessError("Arquivo invalido.");
    const buffer = await file.toBuffer().catch(() => {
      throw new BusinessError("O arquivo passa de 10 MB.", 413);
    });
    const preview = await imports.createPreview(db, buffer, file.filename, request.user.id);
    return { success: true, ...preview, message: preview.has_errors ? "Preview gerado com erros bloqueantes." : "Preview gerado." };
  });

  app.post("/imports/preview/:previewId/confirm", async (request) => {
    const { previewId } = request.params as { previewId: string };
    const report = await imports.confirmImport(db, previewId, request.user.id, (request.body ?? {}) as Record<string, unknown>);
    return { success: true, ...report, message: report.batch.error_rows ? "Importacao concluida com erros." : "Importacao concluida." };
  });

  app.get("/imports/:id", async (request) => imports.getReport(db, param(request)));
}
