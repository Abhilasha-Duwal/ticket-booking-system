import { api } from './axios'
import type { TicketType } from '../types/ticket-type'

export async function getTicketTypes(
  signal?: AbortSignal,
): Promise<TicketType[]> {
  const { data } = await api.get<TicketType[]>('/ticket-types', { signal })

  return data
}
