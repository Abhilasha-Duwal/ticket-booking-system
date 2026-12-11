import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpStatus,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { BookingService } from './booking.service';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CreateBookingDto } from './dto/create-booking.dto';

const MAX_HEADER_LENGTH = 64;

function readRequiredHeader(value: string | undefined, name: string): string {
  const header = value?.trim() ?? '';

  if (header.length === 0) {
    throw new BadRequestException(`Header "${name}" is required.`);
  }

  if (header.length > MAX_HEADER_LENGTH) {
    throw new BadRequestException(
      `Header "${name}" must be at most ${MAX_HEADER_LENGTH} characters.`,
    );
  }

  return header;
}

@Controller('bookings')
export class BookingController {
  constructor(private readonly bookingService: BookingService) {}

  @Post()
  async create(
    @Headers('x-user-id') userId: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: CreateBookingDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<BookingResponseDto> {
    const result = await this.bookingService.createBooking({
      userId: readRequiredHeader(userId, 'x-user-id'),
      idempotencyKey: readRequiredHeader(idempotencyKey, 'Idempotency-Key'),
      items: body.items,
    });

    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);

    return result.booking;
  }
}
