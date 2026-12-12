export interface TicketType {
  id: string
  code: string
  name: string
  /** Decimal string, e.g. "50.00". */
  price: string
  totalQuantity: number
  availableQuantity: number
}
