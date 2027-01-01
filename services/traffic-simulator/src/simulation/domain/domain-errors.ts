/**
 * Domain error mapped to RFC 9457 Problem Details at the HTTP boundary.
 */
export class DomainError extends Error {
  constructor(
    public readonly status: number,
    public readonly typeSlug: string,
    public readonly title: string,
    public readonly code: string,
    detail: string,
  ) {
    super(detail);
    this.name = "DomainError";
  }

  static badRequest(code: string, detail: string): DomainError {
    return new DomainError(400, "bad-request", "Bad Request", code, detail);
  }

  static notFound(code: string, detail: string): DomainError {
    return new DomainError(404, "not-found", "Not Found", code, detail);
  }

  static conflict(code: string, detail: string): DomainError {
    return new DomainError(409, "conflict", "Conflict", code, detail);
  }

  static unprocessable(code: string, detail: string): DomainError {
    return new DomainError(
      422,
      "unprocessable-entity",
      "Unprocessable Entity",
      code,
      detail,
    );
  }

  static badGateway(code: string, detail: string): DomainError {
    return new DomainError(502, "bad-gateway", "Bad Gateway", code, detail);
  }
}
