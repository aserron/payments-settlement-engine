import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { Request, Response } from "express";
import { DomainError, ValidationIssue } from "../../domain/domain-errors";

interface ProblemDetailsBody {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  errors?: ValidationIssue[];
}

const ERROR_BASE_URI = "https://errors.payments-settlement-engine.local";

function isJsonSyntaxError(exception: unknown): exception is SyntaxError & { status?: number } {
  return (
    exception instanceof SyntaxError &&
    "status" in exception &&
    exception.status === 400
  );
}

@Catch()
export class ProblemDetailsExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const instance = request.originalUrl || request.url;

    let body: ProblemDetailsBody;

    if (exception instanceof DomainError) {
      body = {
        type: exception.type,
        title: exception.title,
        status: exception.status,
        detail: exception.detail,
        instance,
        code: exception.code,
        ...(exception.errors ? { errors: exception.errors } : {}),
      };
    } else if (isJsonSyntaxError(exception)) {
      body = {
        type: `${ERROR_BASE_URI}/bad-request`,
        title: "Bad Request",
        status: HttpStatus.BAD_REQUEST,
        detail: "Malformed JSON request payload.",
        instance,
        code: "MALFORMED_JSON",
      };
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      const detail =
        typeof rawResponse === "string"
          ? rawResponse
          : typeof rawResponse === "object" &&
              rawResponse !== null &&
              "message" in rawResponse
            ? String((rawResponse as { message: unknown }).message)
            : exception.message;

      body = {
        type: `${ERROR_BASE_URI}/http-${status}`,
        title: exception.name.replace(/Exception$/, "") || "HTTP Error",
        status,
        detail,
        instance,
        code: `HTTP_${status}`,
      };
    } else {
      body = {
        type: `${ERROR_BASE_URI}/internal-error`,
        title: "Internal Server Error",
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        detail: "An unexpected internal error occurred.",
        instance,
        code: "INTERNAL_ERROR",
      };
    }

    response
      .status(body.status)
      .setHeader("Content-Type", "application/problem+json; charset=utf-8")
      .json(body);
  }
}
