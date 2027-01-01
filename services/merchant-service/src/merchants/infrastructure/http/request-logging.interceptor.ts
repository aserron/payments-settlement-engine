import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Request, Response } from "express";
import { Observable, tap } from "rxjs";

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const incomingId = request.headers["x-request-id"];
    const requestId =
      typeof incomingId === "string" && incomingId.length > 0
        ? incomingId
        : randomUUID();
    response.setHeader("x-request-id", requestId);

    const start = Date.now();
    return next.handle().pipe(
      tap({
        next: () => {
          this.log(requestId, request, response.statusCode, Date.now() - start);
        },
        error: () => {
          this.log(requestId, request, response.statusCode, Date.now() - start);
        },
      }),
    );
  }

  private log(
    requestId: string,
    request: Request,
    statusCode: number,
    durationMs: number,
  ): void {
    const entry = {
      level: "info",
      service: "merchant-service",
      request_id: requestId,
      method: request.method,
      path: request.originalUrl || request.url,
      status: statusCode,
      duration_ms: durationMs,
      timestamp: new Date().toISOString(),
    };
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  }
}
