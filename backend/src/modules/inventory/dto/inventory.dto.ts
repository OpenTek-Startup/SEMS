import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ITEM_CATEGORIES, MAX_PRICE, MAX_QUANTITY, MAX_SALE_LINES, SALE_METHODS } from '../inventory-rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ItemDto {
  @IsString()
  @MaxLength(40)
  sku: string;

  @IsString()
  @MaxLength(150)
  name: string;

  @IsIn([...ITEM_CATEGORIES], { message: `category must be one of: ${ITEM_CATEGORIES.join(', ')}.` })
  category: string;

  @IsInt()
  @Min(0)
  @Max(MAX_PRICE)
  unitPrice: number;

  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITY)
  reorderLevel: number;

  /** Only when changing an item: false stops selling it. */
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  /** Only when creating an item: the stock it starts with. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITY)
  openingStock?: number;
}

export class StockChangeDto {
  @IsInt()
  @Min(-MAX_QUANTITY)
  @Max(MAX_QUANTITY)
  quantity: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class SaleLineDto {
  @IsUUID('all', { message: 'itemId must be an id.' })
  itemId: string;

  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity: number;
}

export class SaleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SALE_LINES)
  @ValidateNested({ each: true })
  @Type(() => SaleLineDto)
  lines: SaleLineDto[];

  @IsIn([...SALE_METHODS], { message: `method must be one of: ${SALE_METHODS.join(', ')}.` })
  method: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  buyer?: string | null;

  @IsOptional()
  @IsUUID('all', { message: 'studentId must be an id.' })
  studentId?: string | null;
}

export class SalesQueryDto {
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date (YYYY-MM-DD).' })
  from?: string;

  @IsOptional()
  @Matches(DAY, { message: 'to must be a date (YYYY-MM-DD).' })
  to?: string;
}

export class VoidSaleDto {
  @IsString()
  @MaxLength(300)
  reason: string;
}
