import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { BookingService } from './booking.service';
import { BookingDetailResponseDto } from './dto/booking-detail-response.dto';
import { BookingListResponseDto } from './dto/booking-list-response.dto';
import { BookingResponseDto } from './dto/booking-response.dto';
import { CreateBookingDto } from './dto/create-booking.dto';
import { FindBookingParamsDto } from './dto/find-booking-params.dto';
import { FindBookingsQueryDto } from './dto/find-bookings-query.dto';
import { PayBookingDto } from './dto/pay-booking.dto';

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

  /**
   * Simulated payment. `outcome` is a simulation switch, not a real charge:
   * no payment provider or external API is contacted. Both simulated outcomes
   * answer 200 with the same body shape as `GET /bookings/:id`.
   */
  @Post(':id/pay')
  @HttpCode(HttpStatus.OK)
  async pay(
    @Headers('x-user-id') userId: string | undefined,
    @Param() params: FindBookingParamsDto,
    @Body() body: PayBookingDto,
  ): Promise<BookingDetailResponseDto> {
    return this.bookingService.payForBooking({
      userId: readRequiredHeader(userId, 'x-user-id'),
      bookingId: params.id,
      outcome: body.outcome,
    });
  }

  @Get()
  async findAll(
    @Headers('x-user-id') userId: string | undefined,
    @Query() query: FindBookingsQueryDto,
  ): Promise<BookingListResponseDto> {
    return this.bookingService.findBookingsForUser({
      userId: readRequiredHeader(userId, 'x-user-id'),
      page: query.page,
      limit: query.limit,
      status: query.status,
    });
  }

  @Get(':id')
  async getOne(
    @Headers('x-user-id') userId: string | undefined,
    @Param() params: FindBookingParamsDto,
  ): Promise<BookingDetailResponseDto> {
    return this.bookingService.getBookingForUser(
      readRequiredHeader(userId, 'x-user-id'),
      params.id,
    );
  }
}
