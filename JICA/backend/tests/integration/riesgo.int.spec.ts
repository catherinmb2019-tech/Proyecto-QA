// backend/tests/integration/riesgo.int.spec.ts
// CP-RF06-01 · El sistema calcula el nivel de riesgo y el score (Funcional · Integración · Camino feliz)
// Resultado esperado (definido antes de ejecutar):
//   GET /api/v1/opportunities/:id/financial-detail responde 200 con los campos riskLevel y score,
//   y el nivel corresponde al score según la regla del README 3.16:
//   score >= 80 -> LOW; score >= 50 -> MEDIUM; score < 50 -> HIGH.

import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('Riesgo de una oportunidad (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  // Datos sintéticos, propios de la prueba. No dependen del seed.
  const testEmail = 'qa.rf06.01@jica.test';
  const negocio = 'QA RF06 Riesgo';
  let investorId: string;
  let opportunityId: string;

  async function limpiar() {
    const opps = await prisma.investmentOpportunity.findMany({
      where: { businessName: negocio },
      select: { id: true },
    });
    const oppIds = opps.map((o) => o.id);
    await prisma.businessFinancialMetric.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: oppIds } } });
    await prisma.investor.deleteMany({ where: { user: { email: testEmail } } });
    await prisma.user.deleteMany({ where: { email: testEmail } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    app = moduleRef.createNestApplication();
    // Misma configuración que main.ts
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    await limpiar();

    const user = await prisma.user.create({
      data: {
        email: testEmail,
        password: 'no-se-usa-en-esta-prueba',
        firstName: 'Qa',
        lastName: 'Riesgo',
        role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    investorId = user.investor!.id;

    const oportunidad = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF06 Oportunidad',
        description: 'Oportunidad sintética para RF-06',
        businessName: negocio,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 20000,
        currentAmount: 5000,
        minAmount: 750,
        riskLevel: 'medium',
        estimatedReturn: 9,
        status: 'available',
        metrics: {
          create: [
            { month: '2026-01', revenue: 10000, grossMargin: 0.4, operatingMargin: 0.15, customerCount: 120, averageTicket: 20 },
            { month: '2026-02', revenue: 11000, grossMargin: 0.42, operatingMargin: 0.16, customerCount: 130, averageTicket: 21 },
          ],
        },
      },
    });
    opportunityId = oportunidad.id;
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  it('CP-RF06-01: el detalle financiero trae riskLevel y score, y el nivel corresponde al score', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/opportunities/${opportunityId}/financial-detail`)
      .set('x-investor-id', investorId);

    expect(res.status).toBe(200);

    // Campos de riesgo que realmente devuelve la API
    const camposRiesgo = Object.keys(res.body)
      .filter((k) => /risk|score/i.test(k))
      .sort();
    expect(camposRiesgo).toEqual(expect.arrayContaining(['riskLevel', 'score']));

    // Si hay score, el nivel debe corresponder a los rangos del README
    const score = Number(res.body.score);
    const nivelEsperado = score >= 80 ? 'LOW' : score >= 50 ? 'MEDIUM' : 'HIGH';
    expect(String(res.body.riskLevel).toUpperCase()).toBe(nivelEsperado);
  });
});