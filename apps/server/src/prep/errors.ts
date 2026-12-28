export class PrepNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrepNotFoundError";
  }
}

export class PrepValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrepValidationError";
  }
}

export class PrepConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrepConflictError";
  }
}

export class PrepUpstreamError extends Error {
  readonly statusCode: number | null;

  constructor(message: string, statusCode: number | null = null) {
    super(message);
    this.name = "PrepUpstreamError";
    this.statusCode = statusCode;
  }
}
