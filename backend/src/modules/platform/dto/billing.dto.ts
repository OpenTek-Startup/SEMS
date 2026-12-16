import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { BILLING_CYCLES } from '../billing-rules';

/** A school's billing settings (FR-PL-02). */
export class BillingSettingsDto {
  @IsIn([...BILLING_CYCLES], { message: 'cycle must be monthly, quarterly or yearly.' })
  cycle: string;

  /** The school's own monthly price in XAF; null or absent: the plan's price. */
  @IsOptional()
  @IsInt({ message: 'The price is a whole number of francs.' })
  price?: number | null;

  /** false: an unpaid invoice never suspends this school. Absent: unchanged. */
  @IsOptional()
  @IsBoolean()
  autoSuspend?: boolean;
}

/** Marking an invoice paid. */
export class SettleInvoiceDto {
  @IsString()
  @MaxLength(80)
  reference: string;

  /** YYYY-MM-DD; absent: today */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'paidOn is a date, YYYY-MM-DD.' })
  paidOn?: string;
}

export class VoidInvoiceDto {
  @IsString()
  @MaxLength(300)
  reason: string;
}

export class InvoicesQueryDto {
  @IsOptional()
  @IsIn(['open', 'overdue', 'paid', 'void', 'all'])
  status?: string;
}
