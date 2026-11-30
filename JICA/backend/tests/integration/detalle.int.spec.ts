// RF-05 Detalle financiero · Responsable: Evelyn
// Resultados esperados escritos ANTES de ejecutar (ver Excel).
import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('RF-05 Detalle financiero (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const email = 'qa.rf05@jica.test';
  const negocio = 'QA RF05 Detalle';
  let investorId: string;
  let oppId: string;

  async function limpiar() {
    const ids = (
      await prisma.investmentOpportunity.findMany({ where: { businessName: negocio }, select: { id: true } })
    ).map((o) => o.id);
    await prisma.businessFinancialMetric.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: ids } } });
    await prisma.investor.deleteMany({ where: { user: { email } } });
    await prisma.user.deleteMany({ where: { email } });
  }

  const detalle = (id: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/opportunities/${id}/financial-detail`)
      .set('x-investor-id', investorId);

  beforeAll(async () => {
    const ref = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = ref.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true, forbidNonWhitelisted: true, transform: true,
      transformOptions: { enableImplicitConversion: true },
    }));
    await app.init();
    prisma = app.get(PrismaService);

    await limpiar();
    const u = await prisma.user.create({
      data: {
        email, password: 'no-se-usa', firstName: 'Qa', lastName: 'Rf05', role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    investorId = u.investor!.id;

    const opp = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF05', description: 'Oportunidad sintética', businessName: negocio,
        category: 'Gastronomía', location: 'Local', targetAmount: 20000, currentAmount: 5000,
        minAmount: 500, riskLevel: 'low', estimatedReturn: 12, status: 'available',
      },
    });
    oppId = opp.id;

    // Se guardan DESORDENADAS a propósito (para CP-RF05-03)
    for (const [month, revenue] of [['2026-03', 13000], ['2026-01', 10000], ['2026-02', 11500]] as const) {
      await prisma.businessFinancialMetric.create({
        data: { opportunityId: oppId, month, revenue, grossMargin: 60, operatingMargin: 20, customerCount: 900, averageTicket: 12 },
      });
    }
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  it('CP-RF05-01: 200 con nivel de riesgo y métricas de rendimiento por mes', async () => {
    const res = await detalle(oppId);
    expect(res.status).toBe(200);
    expect(res.body.riskLevel).toBe('low');
    expect(res.body.financialMetrics).toHaveLength(3);
    for (const m of res.body.financialMetrics) {
      expect(typeof m.revenue).toBe('number');
      expect(typeof m.grossMargin).toBe('number');
      expect(typeof m.operatingMargin).toBe('number');
    }
  });

  it('CP-RF05-02: id inexistente -> 404 con formato estándar, sin datos internos', async () => {
    const res = await detalle('00000000-0000-4000-8000-000000000000');
    expect(res.status).toBe(404);
    expect(res.body.statusCode).toBe(404);
    expect(typeof res.body.message).toBe('string');
    expect(JSON.stringify(res.body)).not.toMatch(/prisma|stack/i);
  });

  it('CP-RF05-03: las métricas vienen ordenadas por mes ascendente', async () => {
    const res = await detalle(oppId);
    const meses = res.body.financialMetrics.map((m: { month: string }) => m.month);
    expect(meses).toEqual(['2026-01', '2026-02', '2026-03']);
  });

  it('CP-RF05-04: id con formato inválido -> 400 o 404, nunca 500', async () => {
    const res = await detalle('abc');
    expect([400, 404]).toContain(res.status);
  });
});