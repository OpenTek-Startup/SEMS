import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { ItemDto, SaleDto, SalesQueryDto, StockChangeDto, VoidSaleDto } from './dto/inventory.dto';
import { InventoryService } from './inventory.service';

const ip = (req: Request) => req.ip ?? null;
const ITEMS = 'inventory.item.manage';
const SELL = 'inventory.sale.record';
const VOID = 'inventory.sale.void';
const VIEW = 'inventory.report.view';

/**
 * /api/inventory — inventory and point of sale (module "inventory", SRS FR-FN-05).
 *   GET  /inventory/items                    items, stock value, items to reorder   (inventory.report.view)
 *   POST /inventory/items                    add an item                           (inventory.item.manage)
 *   PUT  /inventory/items/:id                change it                             (inventory.item.manage)
 *   POST /inventory/items/:id/restock        a delivery: adds to the stock         (inventory.item.manage)
 *   POST /inventory/items/:id/adjust         a count, loss or damage, with a note  (inventory.item.manage)
 *   GET  /inventory/items/:id/movements      the stock history of an item          (inventory.report.view)
 *   POST /inventory/sales                    sell at the counter                   (inventory.sale.record)
 *   GET  /inventory/sales?from=&to=          sales and takings of a period         (inventory.report.view)
 *   GET  /inventory/sales/:id                one sale, as a receipt                (inventory.sale.record)
 *   POST /inventory/sales/:id/void           void it; the items come back          (inventory.sale.void)
 */
@Controller('inventory')
@RequireModule('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('items')
  @RequirePermission(VIEW)
  items() {
    return this.inventory.items();
  }

  @Post('items')
  @RequirePermission(ITEMS)
  createItem(@CurrentAuth() auth: AuthContext, @Body() dto: ItemDto, @Req() req: Request) {
    return this.inventory.createItem(auth, dto, ip(req));
  }

  @Put('items/:id')
  @RequirePermission(ITEMS)
  updateItem(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ItemDto, @Req() req: Request) {
    return this.inventory.updateItem(auth, id, dto, ip(req));
  }

  @Post('items/:id/restock')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(ITEMS)
  restock(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StockChangeDto, @Req() req: Request) {
    return this.inventory.changeStock(auth, id, 'restock', dto.quantity, dto.note, ip(req));
  }

  @Post('items/:id/adjust')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(ITEMS)
  adjust(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StockChangeDto, @Req() req: Request) {
    return this.inventory.changeStock(auth, id, 'adjustment', dto.quantity, dto.note, ip(req));
  }

  @Get('items/:id/movements')
  @RequirePermission(VIEW)
  movements(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.movements(id);
  }

  @Post('sales')
  @RequirePermission(SELL)
  sell(@CurrentAuth() auth: AuthContext, @Body() dto: SaleDto, @Req() req: Request) {
    return this.inventory.sell(auth, dto, ip(req));
  }

  @Get('sales')
  @RequirePermission(VIEW)
  sales(@Query() q: SalesQueryDto) {
    return this.inventory.sales(q.from, q.to);
  }

  @Get('sales/:id')
  @RequirePermission(SELL)
  sale(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventory.saleView(id);
  }

  @Post('sales/:id/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermission(VOID)
  voidSale(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: VoidSaleDto, @Req() req: Request) {
    return this.inventory.voidSale(auth, id, dto.reason, ip(req));
  }
}
