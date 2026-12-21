import { Injectable, OnModuleInit } from '@nestjs/common';
import { RedisService } from '../../common/redis/redis.service';
import { SessionRegistryService } from './session-registry.service';

export interface CrossNodeEnvelope {
  kind: 'USER_FRAME' | 'ORG_EVENT';
  targetUserId?: string;
  targetSocketId?: string;
  organizationId: string;
  branchId: string | null;
  frameType?: number;
  eventType?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

type NodeHandler = (envelope: CrossNodeEnvelope) => void;

@Injectable()
export class HubPubSubService implements OnModuleInit {
  private readonly handlers = new Set<NodeHandler>();

  constructor(
    private readonly redis: RedisService,
    private readonly sessions: SessionRegistryService,
  ) {}

  private nodeChannel(nodeId: string) {
    return `hub:node:${nodeId}`;
  }

  private broadcastChannel() {
    return 'hub:events';
  }

  async onModuleInit() {
    await this.redis.subscribe(this.nodeChannel(this.sessions.nodeId), (raw) => {
      this.dispatchLocal(raw);
    });
    await this.redis.subscribe(this.broadcastChannel(), (raw) => {
      this.dispatchLocal(raw);
    });
  }

  onEnvelope(handler: NodeHandler): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  async publishToNode(nodeId: string, envelope: CrossNodeEnvelope): Promise<void> {
    await this.redis.publish(this.nodeChannel(nodeId), JSON.stringify(envelope));
  }

  async publishBroadcast(envelope: CrossNodeEnvelope): Promise<void> {
    await this.redis.publish(this.broadcastChannel(), JSON.stringify(envelope));
  }

  private dispatchLocal(raw: string) {
    try {
      const parsed = JSON.parse(raw) as CrossNodeEnvelope;
      for (const h of this.handlers) h(parsed);
    } catch {
      // ignore malformed pubsub message
    }
  }
}
