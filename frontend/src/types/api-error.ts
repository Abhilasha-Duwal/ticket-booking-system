/**
 * Shape of the JSON error body returned by NestJS.
 * `message` is a string for most errors and an array of strings for
 * validation errors.
 */
export interface NestErrorBody {
  statusCode?: number
  message?: string | string[]
  error?: string
}

interface ApiErrorOptions {
  statusCode?: number | null
  messages?: readonly string[]
}

export class ApiError extends Error {
  readonly statusCode: number | null

  readonly messages: readonly string[]

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message)
    this.name = 'ApiError'
    this.statusCode = options.statusCode ?? null
    this.messages = options.messages ?? [message]
  }
}
