import { BadRequestException, Body, ConflictException, Controller, Get, Inject, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { applyRelay, MAX_ACTIONS, replayRelay, unpackRelay, type Action, type RelayLog } from '@zzjl/contracts';
import { IsArray, IsInt, IsString, Length, MaxLength, Min } from 'class-validator';
import { PrismaService } from '../../database/prisma.service';
import { IdentityService } from './identity.service';
import { LocalDevelopmentGuard } from './local-development.guard';

class CreateRelayDto {
  @IsString() @MaxLength(180000) text!: string;
  @IsString() @MaxLength(64) key!: string;
}
class ScorerDto {
  @IsInt() @Min(0) revision!: number;
  @IsString() @Length(8, 64) deviceKey!: string;
}
class RelayActionDto extends ScorerDto {
  @IsArray() action!: Action;
}
const scoringActions = new Set(['s', 'g', 'b', 'c', 'h', 'x', 'u', 'w', 'z', 'r', 'e']);
@UseGuards(LocalDevelopmentGuard)
@Controller('team-relays')
export class TeamRelaysController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(IdentityService) private readonly identity: IdentityService) {}
  private async owner() { return (await this.identity.ensureUser('local-development-organizer')).id; }

  @Get()
  async list() {
    return this.prisma.teamRelay.findMany({ where: { ownerId: await this.owner() }, select: { id: true, name: true }, orderBy: { updatedAt: 'desc' } });
  }
  @Get(':id')
  async get(@Param('id') id: string) {
    return this.publicRow(await this.find(id));
  }
  private async find(id: string) {
    const relay = await this.prisma.teamRelay.findFirst({ where: { id, ownerId: await this.owner() } });
    if (!relay) throw new NotFoundException('团体活动不存在');
    return relay;
  }
  private publicRow(row: { id: string; name: string; revision: number; actions: unknown }) {
    return { id: row.id, name: row.name, revision: row.revision, actions: row.actions };
  }
  @Post()
  async create(@Body() body: CreateRelayDto) {
    const actions = this.validate(() => unpackRelay(body.text));
    const state = replayRelay(actions);
    const ownerId = await this.owner();
    // 使用创建请求键防止网络重试产生两个活动。新导入会使用新的请求键。
    return this.publicRow(await this.prisma.teamRelay.upsert({
      where: { ownerId_createKey: { ownerId, createKey: body.key } },
      create: { ownerId, createKey: body.key, name: state.name, actions },
      update: {},
    }));
  }
  @Put(':id/scorer')
  async claim(@Param('id') id: string, @Body() body: ScorerDto) {
    const row = await this.find(id);
    const changed = await this.prisma.teamRelay.updateMany({
      where: { id, ownerId: row.ownerId, revision: body.revision },
      data: { scorerKey: body.deviceKey, revision: { increment: 1 } },
    });
    if (!changed.count) throw new ConflictException('活动已在其他设备更新，请刷新后接管');
    return this.publicRow({ ...row, revision: row.revision + 1 });
  }
  @Put(':id')
  async update(@Param('id') id: string, @Body() body: RelayActionDto) {
    const row = await this.find(id);
    const actions = row.actions as RelayLog;
    if (row.revision !== body.revision) throw new ConflictException('活动已在其他设备更新，请刷新后继续');
    if (scoringActions.has(body.action[0]) && row.scorerKey && row.scorerKey !== body.deviceKey) throw new ConflictException('当前由另一台设备计分，请先接管计分');
    if (actions.length >= MAX_ACTIONS) throw new ConflictException('已达到记录上限，请导出并建立新活动');
    const state = this.validate(() => {
      const next = applyRelay(replayRelay(actions), body.action);
      return next;
    });
    // 乐观锁保证同一比分版本只会接受一次写入，并同步保存动作与版本。
    const result = await this.prisma.teamRelay.updateMany({
      where: { id, ownerId: row.ownerId, revision: body.revision },
      data: { actions: [...actions, body.action], revision: { increment: 1 }, name: state.name,
        scorerKey: scoringActions.has(body.action[0]) ? body.deviceKey : row.scorerKey },
    });
    if (!result.count) throw new ConflictException('活动已在其他设备更新，请刷新后继续');
    return this.publicRow({ ...row, revision: row.revision + 1, name: state.name, actions: [...actions, body.action] });
  }
  private validate<T>(operation: () => T): T {
    try { return operation(); }
    catch (error) { throw new BadRequestException(error instanceof Error ? error.message : '比赛记录无效'); }
  }
}
