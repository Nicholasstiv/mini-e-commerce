import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { REDIS } from '../src/redis/redis.module';

type UserBody = { id: string };

type ProductBody = { id: string; stock: number; priceCents: number };

type OrderItemBody = {
  productId: string;
  quantity: number;
  unitPriceCents: number;
};

type OrderBody = {
  id: string;
  status: string;
  totalCents: number;
  items: OrderItemBody[];
};

describe('Orders (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let redis: Redis;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<INestApplication<App>>();
    configureApp(app);
    await app.init();

    dataSource = app.get(DataSource);
    redis = app.get<Redis>(REDIS);

    if (!String(dataSource.options.database).endsWith('_test')) {
      throw new Error('E2E tests must run against a *_test database');
    }
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE "order_item", "order", "product", "user" CASCADE',
    );
    await redis.flushdb();
  });

  afterAll(async () => {
    await redis.quit();
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  async function createUser(email = 'cliente@teste.com'): Promise<UserBody> {
    const res = await http()
      .post('/users')
      .send({ email, password: 'senha12345' })
      .expect(201);
    return res.body as UserBody;
  }

  async function createProduct(
    priceCents: number,
    stock: number,
    name = 'Produto',
  ): Promise<ProductBody> {
    const res = await http()
      .post('/products')
      .send({ name, priceCents, stock })
      .expect(201);
    return res.body as ProductBody;
  }

  async function getStock(productId: string): Promise<number> {
    const res = await http().get(`/products/${productId}`).expect(200);
    return (res.body as ProductBody).stock;
  }

  it('cria um pedido válido, calcula o total e decrementa o estoque', async () => {
    const user = await createUser();
    const iphone = await createProduct(100000, 5, 'Iphone');
    const hammer = await createProduct(1999, 8, 'Hammer');

    const res = await http()
      .post('/orders')
      .send({
        userId: user.id,
        items: [
          { productId: iphone.id, quantity: 2 },
          { productId: hammer.id, quantity: 5 },
        ],
      })
      .expect(201);

    const order = res.body as OrderBody;

    expect(order.status).toBe('pending');
    expect(order.totalCents).toBe(2 * 100000 + 5 * 1999);
    expect(order.items).toHaveLength(2);

    expect(await getStock(iphone.id)).toBe(3);
    expect(await getStock(hammer.id)).toBe(3);
  });
});
