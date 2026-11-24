// backend/tests/integration/acceso.int.spec.ts
// CP-RF03-01 · Inversionista accede a lo suyo (Funcional · Integración · Camino feliz)
// Resultado esperado (definido antes de ejecutar):
//   200 en el listado, el detalle y el detalle financiero de oportunidades.
//   El listado incluye la oportunidad de la prueba y solo oportunidades con estado "available".
//   La simulación responde 201 (es un POST) con utilidad 100 y retorno total 1100 para
//   un monto de 1000 con rendimiento de 10%.
//   Las lecturas no modifican ninguna fila. La simulación crea exactamente 1 fila en
//   InvestmentSimulation y ninguna en InvestmentIntent.
//
// CP-RF03-02 · Rol incorrecto en simulación (Seguridad · Integración · Negativo)
// Resultado esperado (definido antes de ejecutar):
//   Un usuario con rol business o admin que intenta simular recibe 403
//   y no se crea ninguna fila en InvestmentSimulation.
//   (El sistema no usa token: la única identidad que acepta es el encabezado
//   x-investor-id, así que se envía el id del usuario business o admin.)
//
// CP-RF03-03 · Identificación ausente, vacía o manipulada (Seguridad · Integración · Frontera)
// Resultado esperado (definido antes de ejecutar):
//   GET /opportunities responde 401 en todas las variantes (sin encabezado, encabezado vacío,
//   Authorization vacío, identidad manipulada que no es un UUID, UUID inexistente),
//   y el cuerpo del error no revela detalles internos (ni el nombre del encabezado
//   x-investor-id ni la palabra "MVP").
//   La variante "token expirado" no aplica: el sistema no emite tokens ni expiración.

import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('Acceso del inversionista (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  // Datos sintéticos, propios de la prueba. No dependen del seed.
  const testEmail = 'qa.rf03.01@jica.test';
  const nombreNegocio = 'QA RF03 Negocio';
  const emailBusiness = 'qa.rf03.02.business@jica.test';
  const emailAdmin = 'qa.rf03.02.admin@jica.test';
  let investorId: string;
  let opportunityId: string;
  let businessUserId: string;
  let adminUserId: string;

  async function contarFilas() {
    return {
      users: await prisma.user.count(),
      investors: await prisma.investor.count(),
      opportunities: await prisma.investmentOpportunity.count(),
      simulations: await prisma.investmentSimulation.count(),
      intents: await prisma.investmentIntent.count(),
    };
  }

  async function limpiar() {
    const opps = await prisma.investmentOpportunity.findMany({
      where: { businessName: nombreNegocio },
      select: { id: true },
    });
    const oppIds = opps.map((o) => o.id);
    await prisma.investmentSimulation.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.businessFinancialMetric.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: oppIds } } });
    await prisma.investor.deleteMany({ where: { user: { email: testEmail } } });
    await prisma.user.deleteMany({
      where: { email: { in: [testEmail, emailBusiness, emailAdmin] } },
    });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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

    // Limpieza previa por si una corrida anterior quedó a medias
    await limpiar();

    const user = await prisma.user.create({
      data: {
        email: testEmail,
        password: 'no-se-usa-en-esta-prueba',
        firstName: 'Qa',
        lastName: 'Acceso',
        role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    investorId = user.investor!.id;

    // Usuarios con otros roles (sin perfil de inversionista), para CP-RF03-02
    const businessUser = await prisma.user.create({
      data: {
        email: emailBusiness,
        password: 'no-se-usa-en-esta-prueba',
        firstName: 'Qa',
        lastName: 'Business',
        role: 'business',
      },
    });
    businessUserId = businessUser.id;

    const adminUser = await prisma.user.create({
      data: {
        email: emailAdmin,
        password: 'no-se-usa-en-esta-prueba',
        firstName: 'Qa',
        lastName: 'Admin',
        role: 'admin',
      },
    });
    adminUserId = adminUser.id;

    const opportunity = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF03 Oportunidad',
        description: 'Oportunidad sintética para pruebas',
        businessName: nombreNegocio,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 10000,
        currentAmount: 0,
        minAmount: 500,
        riskLevel: 'medium',
        estimatedReturn: 10,
        status: 'available',
        metrics: {
          create: [
            {
              month: '2026-01',
              revenue: 1000,
              grossMargin: 50,
              operatingMargin: 10,
              customerCount: 100,
              averageTicket: 10,
            },
          ],
        },
      },
    });
    opportunityId = opportunity.id;
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  describe('CP-RF03-01: investor accede', () => {
    it('GET /opportunities -> 200, incluye la oportunidad y solo estado available, sin escribir', async () => {
      const antes = await contarFilas();

      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      const item = res.body.find(
        (o: { opportunityId: string }) => o.opportunityId === opportunityId,
      );
      expect(item).toBeDefined();
      for (const o of res.body) {
        expect(o.status).toBe('available');
      }

      expect(await contarFilas()).toEqual(antes);
    });

    it('GET /opportunities/:id -> 200 con el resumen de la oportunidad, sin escribir', async () => {
      const antes = await contarFilas();

      const res = await request(app.getHttpServer())
        .get(`/api/v1/opportunities/${opportunityId}`)
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        opportunityId,
        title: 'QA RF03 Oportunidad',
        businessName: nombreNegocio,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 10000,
        currentAmount: 0,
        minAmount: 500,
        riskLevel: 'medium',
        estimatedReturn: 10,
        status: 'available',
      });

      expect(await contarFilas()).toEqual(antes);
    });

    it('GET /opportunities/:id/financial-detail -> 200 con métricas y riesgo, sin escribir', async () => {
      const antes = await contarFilas();

      const res = await request(app.getHttpServer())
        .get(`/api/v1/opportunities/${opportunityId}/financial-detail`)
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        opportunityId,
        description: 'Oportunidad sintética para pruebas',
        riskLevel: 'medium',
        status: 'available',
        riskSummary: 'Nivel de riesgo medium',
      });
      expect(res.body.financialMetrics).toEqual([
        {
          month: '2026-01',
          revenue: 1000,
          grossMargin: 50,
          operatingMargin: 10,
          customerCount: 100,
          averageTicket: 10,
        },
      ]);

      expect(await contarFilas()).toEqual(antes);
    });

    it('POST /opportunities/:id/simulations -> 201 con el cálculo y crea 1 simulación', async () => {
      const antes = await contarFilas();

      const res = await request(app.getHttpServer())
        .post(`/api/v1/opportunities/${opportunityId}/simulations`)
        .set('x-investor-id', investorId)
        .send({ investmentAmount: 1000 });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        opportunityId,
        investorId,
        investmentAmount: 1000,
        estimatedProfit: 100,
        totalReturn: 1100,
        roiUsed: 10,
        riskLevel: 'medium',
      });
      expect(typeof res.body.simulationId).toBe('string');

      // Efecto de lado: exactamente 1 simulación nueva, ninguna intención
      const despues = await contarFilas();
      expect(despues.simulations).toBe(antes.simulations + 1);
      expect(despues.intents).toBe(antes.intents);
      expect(despues.users).toBe(antes.users);
      expect(despues.investors).toBe(antes.investors);
      expect(despues.opportunities).toBe(antes.opportunities);

      const guardada = await prisma.investmentSimulation.findUnique({
        where: { id: res.body.simulationId },
      });
      expect(guardada?.investorId).toBe(investorId);
      expect(Number(guardada?.amount)).toBe(1000);
    });
  });

  describe('CP-RF03-02: rol incorrecto en simulación', () => {
    it.each([
      ['business', () => businessUserId],
      ['admin', () => adminUserId],
    ])('usuario con rol %s -> 403 y no se crea simulación', async (_rol, obtenerId) => {
      const antes = await prisma.investmentSimulation.count();

      const res = await request(app.getHttpServer())
        .post(`/api/v1/opportunities/${opportunityId}/simulations`)
        .set('x-investor-id', obtenerId())
        .send({ investmentAmount: 1000 });

      const despues = await prisma.investmentSimulation.count();

      // Se comparan ambos datos juntos para que, si falla, la salida muestre los dos
      expect({ status: res.status, simulacionesNuevas: despues - antes }).toEqual({
        status: 403,
        simulacionesNuevas: 0,
      });
    });
  });

  describe('CP-RF03-03: identificación ausente, vacía o manipulada', () => {
    const variantes: Array<[string, Record<string, string>]> = [
      ['a) sin encabezado x-investor-id', {}],
      ['b) x-investor-id vacío', { 'x-investor-id': '' }],
      ['c) Authorization "Bearer " vacío y sin x-investor-id', { Authorization: 'Bearer ' }],
      ['d) x-investor-id manipulado (no es un UUID)', { 'x-investor-id': 'identidad-manipulada-123' }],
      ['e) x-investor-id con UUID inexistente', { 'x-investor-id': randomUUID() }],
    ];

    it.each(variantes)('%s -> 401 sin información interna', async (_nombre, encabezados) => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set(encabezados);

      const revelaDetalleInterno = /x-investor-id|MVP/i.test(JSON.stringify(res.body));

      // Se comparan ambos datos juntos para que, si falla, la salida muestre los dos
      expect({ status: res.status, revelaDetalleInterno }).toEqual({
        status: 401,
        revelaDetalleInterno: false,
      });
    });
  });
});