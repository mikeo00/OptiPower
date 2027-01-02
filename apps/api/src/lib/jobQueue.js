import amqplib from 'amqplib';
import { env } from '../config/env.js';
import { captureException } from './errorTracker.js';
import { logger } from './logger.js';

export const QUEUES = {
  FORECASTING: 'optipower.forecasting',
  OPTIMIZATION: 'optipower.optimization',
  REPORTS: 'optipower.reports',
};

const EVENTS = 'optipower.events';

const localHandlers = new Map();
let connectionPromise = null;
let channelPromise = null;

export function registerLocalJobHandler(queueName, handler) {
  localHandlers.set(queueName, handler);
}

async function getRabbitChannel() {
  if (!env.RABBITMQ_URL) return null;
  if (channelPromise) return channelPromise;

  channelPromise = (async () => {
    const conn = await (connectionPromise ??= amqplib.connect(env.RABBITMQ_URL));
    conn.on('close', () => {
      connectionPromise = null;
      channelPromise = null;
    });
    conn.on('error', (err) => {
      logger.warn({ err }, 'RabbitMQ connection error');
      connectionPromise = null;
      channelPromise = null;
    });
    const channel = await conn.createChannel();
    await channel.assertQueue(QUEUES.FORECASTING, { durable: true });
    await channel.assertQueue(QUEUES.OPTIMIZATION, { durable: true });
    await channel.assertQueue(QUEUES.REPORTS, { durable: true });
    return channel;
  })().catch((err) => {
    logger.warn({ err }, 'RabbitMQ unavailable, using in-process async worker fallback');
    connectionPromise = null;
    channelPromise = null;
    return null;
  });

  return channelPromise;
}

export async function enqueueJob(queueName, payload, { app } = {}) {
  const channel = await getRabbitChannel();
  if (channel) {
    channel.sendToQueue(queueName, Buffer.from(JSON.stringify(payload)), {
      persistent: true,
      contentType: 'application/json',
    });
    return { transport: 'rabbitmq', queueName };
  }

  const handler = localHandlers.get(queueName);
  if (handler) {
    setImmediate(() => {
      Promise.resolve(handler(payload, { app })).catch((err) => {
        captureException(err, { queueName, payload }, 'In-process background job failed');
      });
    });
    return { transport: 'in-process', queueName };
  }

  throw new Error(`No handler registered for queue ${queueName}`);
}

export async function startRabbitConsumers(handlers) {
  const conn = await amqplib.connect(env.RABBITMQ_URL);
  conn.on('error', (err) => logger.error({ err }, 'RabbitMQ connection error'));
  for (const [queueName, handler] of Object.entries(handlers)) {
    const channel = await conn.createChannel();
    await channel.assertQueue(queueName, { durable: true });
    await channel.prefetch(1);
    await channel.consume(queueName, async (msg) => {
      if (!msg) return;
      try {
        logger.info({ queueName }, 'Processing job');
        await handler(JSON.parse(msg.content.toString('utf8')));
        channel.ack(msg);
      } catch (err) {
        captureException(err, { queueName }, 'RabbitMQ worker failed processing message');
        channel.nack(msg, false, false);
      }
    });
  }
  return conn;
}

/** Returns a function that sends live events from the worker to every running API. */
export async function openEventPublisher(conn) {
  const channel = await conn.createChannel();
  await channel.assertExchange(EVENTS, 'fanout', { durable: false });
  return (event) => channel.publish(EVENTS, '', Buffer.from(JSON.stringify(event)));
}

/** Calls `onEvent` for each event of the worker, and connects again if RabbitMQ restarts. Returns a function that stops it. */
export function subscribeToEvents(onEvent) {
  let conn = null;
  let stopped = false;
  let timer;
  const retry = () => {
    if (!stopped) timer = globalThis.setTimeout(connect, 5000);
  };
  async function connect() {
    conn = null;
    try {
      conn = await amqplib.connect(env.RABBITMQ_URL);
      conn.on('error', (err) => logger.warn({ err }, 'Event connection error'));
      conn.on('close', retry);
      const channel = await conn.createChannel();
      await channel.assertExchange(EVENTS, 'fanout', { durable: false });
      const { queue } = await channel.assertQueue('', { exclusive: true });
      await channel.bindQueue(queue, EVENTS, '');
      await channel.consume(queue, (msg) => { if (msg) onEvent(JSON.parse(msg.content.toString('utf8'))); }, { noAck: true });
    } catch (err) {
      logger.warn({ err }, 'Live events from the worker are unavailable');
      if (conn) conn.close().catch(() => {});
      else retry();
    }
  }
  connect();
  return () => {
    stopped = true;
    globalThis.clearTimeout(timer);
    conn?.close().catch(() => {});
  };
}
