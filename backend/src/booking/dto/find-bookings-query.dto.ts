import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { BookingStatus } from '../../entities';

export const DEFAULT_BOOKINGS_PAGE = 1;
export const DEFAULT_BOOKINGS_LIMIT = 10;
export const MAX_BOOKINGS_LIMIT = 50;

export class FindBookingsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  readonly page: number = DEFAULT_BOOKINGS_PAGE;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_BOOKINGS_LIMIT)
  readonly limit: number = DEFAULT_BOOKINGS_LIMIT;

  @IsOptional()
  @IsEnum(BookingStatus, {
    message: 'status must be a valid booking status',
  })
  readonly status?: BookingStatus;
}
