import axios from 'axios'
import { ApiError, type NestErrorBody } from '../types/api-error'

const REQUEST_TIMEOUT_MS = 10_000

export const api = axios.create({
  baseURL: '/api',
  timeout: REQUEST_TIMEOUT_MS,
  headers: {
    'Content-Type': 'application/json',
  },
})

function readMessages(body: NestErrorBody | undefined): string[] {
  const message = body?.message

  if (Array.isArray(message)) {
    return message.filter(
      (entry): entry is string =>
        typeof entry === 'string' && entry.trim().length > 0,
    )
  }

  if (typeof message === 'string' && message.trim().length > 0) {
    return [message]
  }

  return []
}

function normalizeError(error: unknown): ApiError {
  if (axios.isAxiosError<NestErrorBody>(error)) {
    if (!error.response) {
      return new ApiError(
        'Unable to reach the server. Please check your connection and try again.',
      )
    }

    const body = error.response.data
    const messages = readMessages(body)
    const statusCode = error.response.status

    return new ApiError(
      messages[0] ??
        body?.error ??
        'The server could not complete the request.',
      {
        statusCode,
        messages: messages.length > 0 ? messages : undefined,
      },
    )
  }

  if (error instanceof Error) {
    return new ApiError(error.message)
  }

  return new ApiError('An unexpected error occurred.')
}

api.interceptors.response.use(
  (response) => response,
  (error: unknown) => Promise.reject(normalizeError(error)),
)
