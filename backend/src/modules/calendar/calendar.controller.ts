import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { CalendarQueryDto, EventDto } from './dto/calendar.dto';
import { CALENDAR_MANAGE, CalendarService } from './calendar.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/calendar — the school's master calendar (module "calendar", SRS FR-CM-04).
 *   GET    /calendar?from=&to=          terms and events of the period (today + 30 days by default)
 *   POST   /calendar/events             add an event         (calendar.event.manage)
 *   PUT    /calendar/events/:id         change it            (calendar.event.manage)
 *   DELETE /calendar/events/:id         remove it            (calendar.event.manage)
 * Reading needs no permission: everyone in the school sees what concerns them.
 */
@Controller('calendar')
@RequireModule('calendar')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  range(@CurrentAuth() auth: AuthContext, @Query() query: CalendarQueryDto) {
    return this.calendar.range(auth, query.from, query.to);
  }

  @Post('events')
  @RequirePermission(CALENDAR_MANAGE)
  create(@CurrentAuth() auth: AuthContext, @Body() dto: EventDto, @Req() req: Request) {
    return this.calendar.create(auth, dto, ip(req));
  }

  @Put('events/:id')
  @RequirePermission(CALENDAR_MANAGE)
  update(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EventDto, @Req() req: Request) {
    return this.calendar.update(auth, id, dto, ip(req));
  }

  @Delete('events/:id')
  @RequirePermission(CALENDAR_MANAGE)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.calendar.remove(auth, id, ip(req));
  }
}
