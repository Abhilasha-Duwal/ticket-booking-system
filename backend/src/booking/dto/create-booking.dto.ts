import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export const MAX_QUANTITY_PER_TICKET_TYPE = 10;
export const MAX_TOTAL_QUANTITY = 20;

export class CreateBookingItemDto {
  @IsUUID()
  readonly ticketTypeId: string;

  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY_PER_TICKET_TYPE)
  readonly quantity: number;
}

export class CreateBookingDto {
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => CreateBookingItemDto)
  readonly items: CreateBookingItemDto[];
}
