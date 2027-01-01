export interface ValidationIssue {
  field: string;
  message: string;
}

const ERROR_BASE_URI = "https://errors.payments-settlement-engine.local";

export abstract class DomainError extends Error {
  public readonly status: number;
  public readonly type: string;
  public readonly title: string;
  public readonly code: string;
  public readonly detail: string;
  public readonly errors?: ValidationIssue[];

  protected constructor(params: {
    status: number;
    type: string;
    title: string;
    code: string;
    detail: string;
    errors?: ValidationIssue[];
  }) {
    super(params.detail);
    this.name = new.target.name;
    this.status = params.status;
    this.type = params.type;
    this.title = params.title;
    this.code = params.code;
    this.detail = params.detail;
    this.errors = params.errors;
  }
}

export class DomainValidationError extends DomainError {
  constructor(detail: string, errors: ValidationIssue[] = []) {
    super({
      status: 422,
      type: `${ERROR_BASE_URI}/validation-error`,
      title: "Unprocessable Entity",
      code: "VALIDATION_ERROR",
      detail,
      errors: errors.length > 0 ? errors : undefined,
    });
  }
}

export class InvalidQueryError extends DomainError {
  constructor(detail: string, errors: ValidationIssue[] = []) {
    super({
      status: 400,
      type: `${ERROR_BASE_URI}/bad-request`,
      title: "Bad Request",
      code: "BAD_REQUEST",
      detail,
      errors: errors.length > 0 ? errors : undefined,
    });
  }
}

export class MerchantNotFoundError extends DomainError {
  constructor(merchantId: string) {
    super({
      status: 404,
      type: `${ERROR_BASE_URI}/merchant-not-found`,
      title: "Merchant Not Found",
      code: "MERCHANT_NOT_FOUND",
      detail: `Merchant '${merchantId}' was not found.`,
    });
  }
}

export class MerchantAlreadyExistsError extends DomainError {
  constructor(merchantId: string) {
    super({
      status: 409,
      type: `${ERROR_BASE_URI}/merchant-already-exists`,
      title: "Merchant Conflict",
      code: "MERCHANT_ALREADY_EXISTS",
      detail: `Merchant '${merchantId}' already exists.`,
    });
  }
}

export class MerchantVersionConflictError extends DomainError {
  constructor(merchantId: string) {
    super({
      status: 409,
      type: `${ERROR_BASE_URI}/merchant-version-conflict`,
      title: "Merchant Concurrent Modification",
      code: "MERCHANT_VERSION_CONFLICT",
      detail: `Merchant '${merchantId}' was modified concurrently; retry update.`,
    });
  }
}
