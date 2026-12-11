import {
  Check,
  Column,
  Entity,
  Index,
  OneToMany,
  OneToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { BookingItem } from './booking-item.entity';
import { Payment } from './payment.entity';

export enum BookingStatus {
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  CONFIRMED = 'CONFIRMED',
  PAYMENT_FAILED = 'PAYMENT_FAILED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
}

@Entity('bookings')
@Unique('uq_bookings_user_idempotency', ['userId', 'idempotencyKey'])
@Index('idx_bookings_user_created', ['userId', 'createdAt'])
@Index('idx_bookings_status_expires', ['status', 'expiresAt'])
@Index('idx_bookings_status_created', ['status', 'createdAt'])
@Check('chk_bookings_total_amount_non_negative', 'total_amount >= 0')
@Check('chk_bookings_currency_usd', "currency = 'USD'")
export class Booking {
  @PrimaryColumn({ type: 'char', length: 36 })
  id: string;

  @Column({ name: 'user_id', type: 'varchar', length: 64 })
  userId: string;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 64 })
  idempotencyKey: string;

  @Column({ type: 'enum', enum: BookingStatus })
  status: BookingStatus;

  @Column({ name: 'total_amount', type: 'decimal', precision: 10, scale: 2 })
  totalAmount: string;

  @Column({ type: 'char', length: 3, default: 'USD' })
  currency: string;

  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expiresAt: Date;

  @Column({
    name: 'paid_at',
    type: 'datetime',
    precision: 3,
    nullable: true,
  })
  paidAt: Date | null;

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

  @OneToMany(() => BookingItem, (bookingItem) => bookingItem.booking)
  items: BookingItem[];

  @OneToOne(() => Payment, (payment) => payment.booking)
  payment: Payment | null;
}
