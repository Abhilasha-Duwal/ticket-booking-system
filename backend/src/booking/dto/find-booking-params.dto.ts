import { IsUUID } from 'class-validator';

export class FindBookingParamsDto {
  @IsUUID()
  readonly id: string;
}
