import type { Order, OrderEvent } from './model';

const steps = [
  ['placed', 'Placed'],
  ['processing', 'Preparing'],
  ['shipped', 'Shipped'],
  ['delivered', 'Delivered'],
] as const;
const labels: Record<OrderEvent['kind'], string> = {
  placed: 'Order placed', processing: 'Preparing your order', shipped: 'Order shipped',
  delivered: 'Delivered', cancelled: 'Order cancelled', paid: 'Payment confirmed', review: 'Payment reference received',
};
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function OrderProgress({ order }: { order: Order }) {
  const stage = steps.findIndex(([key]) => key === order.status);
  const timeline = order.timeline ?? [{ kind: 'placed' as const, occurredAt: order.createdAt }];
  return (
    <section className="store-panel order-progress">
      <h2>Order progress</h2>
      {order.status !== 'cancelled' && (
        <ol className="progress-steps" aria-label="Fulfillment progress">
          {steps.map(([key, step], index) => (
            <li key={key} className={index <= stage ? 'progress-reached' : ''} aria-current={index === stage ? 'step' : undefined}>
              <span aria-hidden="true" />
              {step}
            </li>
          ))}
        </ol>
      )}
      <ol className="order-history" aria-label="Order activity">
        {timeline.map(event => (
          <li key={event.kind}>
            <strong>{labels[event.kind]}</strong>
            {event.occurredAt && <time dateTime={event.occurredAt}>{dateTime.format(new Date(event.occurredAt))}</time>}
          </li>
        ))}
      </ol>
    </section>
  );
}
