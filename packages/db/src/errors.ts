/** Erro de regra de negócio: a mensagem é segura para exibir ao usuário. */
export class BusinessError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "BusinessError";
  }
}

export const notFound = (message = "Registro não encontrado.") => new BusinessError(message, 404);

export const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === "23505";
