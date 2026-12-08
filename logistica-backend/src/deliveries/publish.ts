import type { FastifyInstance } from 'fastify';
import { DELIVERY_SELECT, deliveryView } from './common.js';

/** Load one delivery and push it to the dispatch board. */
export async function publishDelivery(app: FastifyInstance, deliveryId: string, event = 'delivery:updated') {
  const d = (await app.db.query(`${DELIVERY_SELECT} WHERE d.id = $1`, [deliveryId])).rows[0];
  if (!d) return;
  app.realtime.toBoard(d.org_id, event, { delivery: deliveryView(d) });
}
