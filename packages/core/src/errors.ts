export class DomainError extends Error {
  constructor(public readonly code: string, public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'DomainError';
  }
}

export function assertMicros(value: number, name = 'amountMicros'): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError('INVALID_AMOUNT', 422, `${name} must be a non-negative safe integer`);
  }
}

export function assertMonth(month: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new DomainError('INVALID_MONTH', 422, 'Month must use YYYY-MM format');
  }
}
