import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthContext } from '../../core/auth/auth.types';
import { CurrentAuth, RequireModule } from '../../core/auth/decorators';
import { SendMessageDto, StartThreadDto } from './dto/messaging.dto';
import { MessagingService } from './messaging.service';

/**
 * /api/messaging — messaging between teachers, parents and staff
 * (module "messaging", SRS FR-CM-01 and FR-CM-02). Any signed-in school
 * user; who may start a conversation is decided by the communication
 * firewall, and only the two people in a conversation can read it.
 *   GET  /messaging/contacts                 people I may start a conversation with
 *   GET  /messaging/threads                  my conversations, newest first
 *   GET  /messaging/unread                   how many are unread (menu badge)
 *   POST /messaging/threads                  start a conversation
 *   GET  /messaging/threads/:id              a conversation (marks it read)
 *   POST /messaging/threads/:id/messages     reply
 */
@Controller('messaging')
@RequireModule('messaging')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('contacts')
  contacts(@CurrentAuth() auth: AuthContext) {
    return this.messaging.contacts(auth);
  }

  @Get('threads')
  threads(@CurrentAuth() auth: AuthContext) {
    return this.messaging.threads(auth);
  }

  @Get('unread')
  unread(@CurrentAuth() auth: AuthContext) {
    return this.messaging.unread(auth);
  }

  @Post('threads')
  start(@CurrentAuth() auth: AuthContext, @Body() dto: StartThreadDto, @Req() req: Request) {
    return this.messaging.start(auth, dto, req.ip ?? null);
  }

  @Get('threads/:id')
  thread(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.messaging.thread(auth, id);
  }

  @Post('threads/:id/messages')
  send(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SendMessageDto) {
    return this.messaging.send(auth, id, dto.body);
  }
}
