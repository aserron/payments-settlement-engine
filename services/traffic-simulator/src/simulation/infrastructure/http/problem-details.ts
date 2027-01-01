import { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { DomainError } from "../../domain/domain-errors";

const ERROR_BASE_URI = "https://errors.payments-settlement-engine.local";
const PROBLEM_MEDIA_TYPE = "application/problem+json";

export function sendProblem(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  typeSlug: string,
  title: string,
  code: string,
  detail: string,
): FastifyReply {
  return reply
    .code(status)
    .type(PROBLEM_MEDIA_TYPE)
    .send({
      type: `${ERROR_BASE_URI}/${typeSlug}`,
      title,
      status,
      detail,
      instance: request.url,
      code,
    });
}

export function registerProblemDetailsHandlers(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | DomainError | Error, request, reply) => {
    if (err instanceof DomainError) {
      return sendProblem(
        reply,
        request,
        err.status,
        err.typeSlug,
        err.title,
        err.code,
        err.message,
      );
    }

    const fastifyErr = err as FastifyError;
    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return sendProblem(
        reply,
        request,
        400,
        "bad-request",
        "Bad Request",
        "BAD_REQUEST",
        fastifyErr.message || "Malformed request.",
      );
    }

    return sendProblem(
      reply,
      request,
      500,
      "internal-error",
      "Internal Server Error",
      "INTERNAL_ERROR",
      "An unexpected internal error occurred.",
    );
  });

  app.setNotFoundHandler((request, reply) => {
    return sendProblem(
      reply,
      request,
      404,
      "not-found",
      "Not Found",
      "ROUTE_NOT_FOUND",
      `Route ${request.method} ${request.url} was not found.`,
    );
  });
}
