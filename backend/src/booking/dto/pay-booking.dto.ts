import { IsEnum } from 'class-validator';

/**
 * The payment provider is simulated in this phase: the caller states the
 * outcome it wants the simulation to produce instead of a provider deciding
 * it. This enum exists only for that simulation and must not be confused with
 * a real payment intent.
 */
export enum SimulatedPaymentOutcome {
  SUCCESS = 'SUCCESS',
  FAILURE = 'FAILURE',
}

export class PayBookingDto {
  @IsEnum(SimulatedPaymentOutcome, {
    message: 'outcome must be one of the following values: SUCCESS, FAILURE',
  })
  readonly outcome: SimulatedPaymentOutcome;
}
