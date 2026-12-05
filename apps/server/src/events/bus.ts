import { type SseEvent, SseEventSchema } from "@nightswatch/shared";

export type EventBusListener = (event: SseEvent) => void;
export type EventBusErrorHandler = (error: unknown, event: SseEvent) => void;

function reportListenerError(error: unknown, event: SseEvent): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ level: "error", event: "event_bus.listener_failed", eventType: event.type, error: message })}\n`,
  );
}

export class EventBus {
  private readonly listeners = new Set<EventBusListener>();
  private readonly onError: EventBusErrorHandler;

  constructor(onError: EventBusErrorHandler = reportListenerError) {
    this.onError = onError;
  }

  publish(event: SseEvent): void {
    const validated = SseEventSchema.parse(event);
    for (const listener of [...this.listeners]) {
      try {
        listener(validated);
      } catch (error) {
        this.listeners.delete(listener);
        this.onError(error, validated);
      }
    }
  }

  subscribe(listener: EventBusListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}
