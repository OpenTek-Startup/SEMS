import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule, RequirePermission } from '../../core/auth/decorators';
import { AbsenceAlertsDto, BroadcastDto } from './dto/notifications.dto';
import { NOTIFY_ALERTS, NOTIFY_BROADCAST, NOTIFY_LOG, NotificationsService } from './notifications.service';

const ip = (req: Request) => req.ip ?? null;

/**
 * /api/notifications — the bell and the priority notification dispatcher
 * (module "notifications", SRS FR-CM-03).
 *   GET  /notifications/mine                 my notifications (any signed-in school user)
 *   POST /notifications/mine/read-all        mark them all read
 *   POST /notifications/mine/:id/read        mark one read
 *   GET  /notifications/channels             which outside channels are set up    (notifications.log.view)
 *   GET  /notifications/broadcasts           what was sent, newest first           (notifications.log.view)
 *   GET  /notifications/broadcasts/:id       one send, recipient by recipient      (notifications.log.view)
 *   POST /notifications/broadcasts           a notice to everyone, staff or parents (notifications.broadcast.send)
 *   POST /notifications/absence-alerts       alerts for the absences of a day      (notifications.alerts.send)
 *   POST /notifications/fee-reminders        reminders for overdue fees            (notifications.alerts.send)
 */
@Controller('notifications')
@RequireModule('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('mine')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.notifications.mine(auth);
  }

  @Post('mine/read-all')
  @HttpCode(HttpStatus.OK)
  readAll(@CurrentAuth() auth: AuthContext) {
    return this.notifications.markRead(auth, null);
  }

  @Post('mine/:id/read')
  @HttpCode(HttpStatus.OK)
  read(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(auth, id);
  }

  @Get('credits')
  @RequirePermission(NOTIFY_LOG)
  credits() {
    return this.notifications.credits();
  }

  @Get('channels')
  @RequirePermission(NOTIFY_LOG)
  channels() {
    return this.notifications.status();
  }

  @Get('broadcasts')
  @RequirePermission(NOTIFY_LOG)
  broadcasts() {
    return this.notifications.broadcasts();
  }

  @Get('broadcasts/:id')
  @RequirePermission(NOTIFY_LOG)
  broadcast(@Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.broadcastDetail(id);
  }

  @Post('broadcasts')
  @RequirePermission(NOTIFY_BROADCAST)
  send(@CurrentAuth() auth: AuthContext, @Body() dto: BroadcastDto, @Req() req: Request) {
    return this.notifications.broadcast(auth, dto, ip(req));
  }

  @Post('absence-alerts')
  @RequirePermission(NOTIFY_ALERTS)
  absences(@CurrentAuth() auth: AuthContext, @Body() dto: AbsenceAlertsDto, @Req() req: Request) {
    return this.notifications.absenceAlerts(auth, dto.day, ip(req));
  }

  @Post('fee-reminders')
  @RequirePermission(NOTIFY_ALERTS)
  fees(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    return this.notifications.feeReminders(auth, ip(req));
  }
}
