import {
  Check,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { Booking } from './booking.entity';
import { TicketType } from './ticket-type.entity';

@Entity('booking_items')
@Unique('uq_booking_items_booking_ticket_type', ['bookingId', 'ticketTypeId'])
@Index('idx_booking_items_booking_id', ['bookingId'])
@Index('idx_booking_items_ticket_type_id', ['ticketTypeId'])
@Check('chk_booking_items_quantity_positive', 'quantity > 0')
@Check('chk_booking_items_unit_price_non_negative', 'unit_price_snapshot >= 0')
@Check(
  'chk_booking_items_line_total_consistent',
  'line_total = unit_price_snapshot * quantity',
)
export class BookingItem {
  @PrimaryColumn({ type: 'char', length: 36 })
  id: string;

  @Column({ name: 'booking_id', type: 'char', length: 36 })
  bookingId: string;

  @Column({ name: 'ticket_type_id', type: 'char', length: 36 })
  ticketTypeId: string;

  @Column({ name: 'ticket_type_name_snapshot', type: 'varchar', length: 100 })
  ticketTypeNameSnapshot: string;

  @Column({
    name: 'unit_price_snapshot',
    type: 'decimal',
    precision: 10,
    scale: 2,
  })
  unitPriceSnapshot: string;

  @Column({ type: 'int', unsigned: true })
  quantity: number;

  @Column({ name: 'line_total', type: 'decimal', precision: 10, scale: 2 })
  lineTotal: string;

  @Column({
    name: 'created_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
  })
  createdAt: Date;

  @ManyToOne(() => Booking, (booking) => booking.items, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({
    name: 'booking_id',
    foreignKeyConstraintName: 'fk_booking_items_booking_id',
  })
  booking: Booking;

  @ManyToOne(() => TicketType, (ticketType) => ticketType.bookingItems, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({
    name: 'ticket_type_id',
    foreignKeyConstraintName: 'fk_booking_items_ticket_type_id',
  })
  ticketType: TicketType;
}
