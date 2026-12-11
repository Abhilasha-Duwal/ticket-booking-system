import {
  Check,
  Column,
  Entity,
  OneToMany,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { BookingItem } from './booking-item.entity';

@Entity('ticket_types')
@Unique('uq_ticket_types_code', ['code'])
@Check('chk_ticket_types_price_non_negative', 'price >= 0')
@Check('chk_ticket_types_total_quantity_non_negative', 'total_quantity >= 0')
@Check(
  'chk_ticket_types_reserved_quantity_non_negative',
  'reserved_quantity >= 0',
)
@Check('chk_ticket_types_sold_quantity_non_negative', 'sold_quantity >= 0')
@Check(
  'chk_ticket_types_inventory_within_total',
  'reserved_quantity + sold_quantity <= total_quantity',
)
export class TicketType {
  @PrimaryColumn({ type: 'char', length: 36 })
  id: string;

  @Column({ type: 'varchar', length: 32 })
  code: string;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  price: string;

  @Column({ name: 'total_quantity', type: 'int', unsigned: true })
  totalQuantity: number;

  @Column({
    name: 'reserved_quantity',
    type: 'int',
    unsigned: true,
    default: 0,
  })
  reservedQuantity: number;

  @Column({ name: 'sold_quantity', type: 'int', unsigned: true, default: 0 })
  soldQuantity: number;

  @Column({
    name: 'created_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt: Date;

  @Column({
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt: Date;

  @OneToMany(() => BookingItem, (bookingItem) => bookingItem.ticketType)
  bookingItems: BookingItem[];
}
