import { BookingDetailResponseDto } from './booking-detail-response.dto';

export class BookingPaginationDto {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export class BookingListResponseDto {
  readonly data: BookingDetailResponseDto[];
  readonly pagination: BookingPaginationDto;
}
