// backend/tests/integration/opportunities.int.spec.ts
// CP-RF04-01 · Listado de oportunidades (Funcional · Integración · Camino feliz)
// Resultado esperado (definido antes de ejecutar):
//   GET /opportunities responde 200 con un arreglo que:
//   - incluye la oportunidad disponible de la prueba con sus 11 campos resumidos
//     (opportunityId, title, businessName, category, location, targetAmount, currentAmount,
//      minAmount, riskLevel, estimatedReturn, status) y los montos como números;
//   - no incluye la oportunidad cerrada de la prueba;
//   - solo contiene oportunidades con estado "available", todas con los mismos 11 campos.
//   El listado no modifica ninguna fila.
//
// CP-RF04-02 · Oportunidad inactiva fuera del listado (Funcional · Integración · Negativo)
// Resultado esperado (definido antes de ejecutar):
//   Una oportunidad inactiva no aparece en el listado, mientras la oportunidad disponible
//   de la prueba sí sigue apareciendo. "Inactiva" se interpreta de tres formas:
//   a) estado "closed"; b) estado "reserved"; c) eliminada lógicamente
//   (deletedAt con valor, aunque su estado sea "available").

import 'dotenv/config';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { HttpExceptionFilter } from '../../src/common/filters/http-exception.filter';

describe('Listado de oportunidades (integración)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  // Datos sintéticos, propios de la prueba. No dependen del seed.
  const testEmail = 'qa.rf04.01@jica.test';
  const negocioDisponible = 'QA RF04 Disponible';
  const negocioCerrado = 'QA RF04 Cerrada';
  const negocioReservado = 'QA RF04 Reservada';
  const negocioEliminado = 'QA RF04 Eliminada';
  let investorId: string;
  let idDisponible: string;
  let idCerrada: string;
  let idReservada: string;
  let idEliminada: string;

  const CAMPOS_RESUMEN = [
    'opportunityId',
    'title',
    'businessName',
    'category',
    'location',
    'targetAmount',
    'currentAmount',
    'minAmount',
    'riskLevel',
    'estimatedReturn',
    'status',
  ].sort();

  async function contarFilas() {
    return {
      users: await prisma.user.count(),
      investors: await prisma.investor.count(),
      opportunities: await prisma.investmentOpportunity.count(),
      metrics: await prisma.businessFinancialMetric.count(),
      simulations: await prisma.investmentSimulation.count(),
      intents: await prisma.investmentIntent.count(),
    };
  }

  async function limpiar() {
    const opps = await prisma.investmentOpportunity.findMany({
      where: {
        businessName: {
          in: [negocioDisponible, negocioCerrado, negocioReservado, negocioEliminado],
        },
      },
      select: { id: true },
    });
    const oppIds = opps.map((o) => o.id);
    await prisma.investmentSimulation.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.businessFinancialMetric.deleteMany({ where: { opportunityId: { in: oppIds } } });
    await prisma.investmentOpportunity.deleteMany({ where: { id: { in: oppIds } } });
    await prisma.investor.deleteMany({ where: { user: { email: testEmail } } });
    await prisma.user.deleteMany({ where: { email: testEmail } });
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
        lastName: 'Listado',
        role: 'investor',
        investor: { create: { phone: '0000-0000' } },
      },
      include: { investor: true },
    });
    investorId = user.investor!.id;

    const disponible = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF04 Oportunidad disponible',
        description: 'Oportunidad sintética disponible',
        businessName: negocioDisponible,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 20000,
        currentAmount: 5000,
        minAmount: 750,
        riskLevel: 'low',
        estimatedReturn: 9,
        status: 'available',
      },
    });
    idDisponible = disponible.id;

    const cerrada = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF04 Oportunidad cerrada',
        description: 'Oportunidad sintética cerrada',
        businessName: negocioCerrado,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 30000,
        currentAmount: 30000,
        minAmount: 1000,
        riskLevel: 'high',
        estimatedReturn: 12,
        status: 'closed',
      },
    });
    idCerrada = cerrada.id;

    const reservada = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF04 Oportunidad reservada',
        description: 'Oportunidad sintética reservada',
        businessName: negocioReservado,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 15000,
        currentAmount: 2000,
        minAmount: 500,
        riskLevel: 'medium',
        estimatedReturn: 10,
        status: 'reserved',
      },
    });
    idReservada = reservada.id;

    const eliminada = await prisma.investmentOpportunity.create({
      data: {
        title: 'QA RF04 Oportunidad eliminada',
        description: 'Oportunidad sintética eliminada de forma lógica',
        businessName: negocioEliminado,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 18000,
        currentAmount: 3000,
        minAmount: 600,
        riskLevel: 'medium',
        estimatedReturn: 8,
        status: 'available',
        deletedAt: new Date(),
      },
    });
    idEliminada = eliminada.id;
  });

  afterAll(async () => {
    await limpiar();
    await app.close();
  });

  describe('CP-RF04-01: lista oportunidades', () => {
    it('GET /opportunities -> 200 con la oportunidad disponible y sus 11 campos resumidos', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);

      const item = res.body.find(
        (o: { opportunityId: string }) => o.opportunityId === idDisponible,
      );
      expect(item).toEqual({
        opportunityId: idDisponible,
        title: 'QA RF04 Oportunidad disponible',
        businessName: negocioDisponible,
        category: 'Gastronomía',
        location: 'Local',
        targetAmount: 20000,
        currentAmount: 5000,
        minAmount: 750,
        riskLevel: 'low',
        estimatedReturn: 9,
        status: 'available',
      });
    });

    it('GET /opportunities -> no incluye la cerrada y todas son available con los mismos campos', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(
        res.body.some((o: { opportunityId: string }) => o.opportunityId === idCerrada),
      ).toBe(false);

      for (const o of res.body) {
        expect(o.status).toBe('available');
        expect(Object.keys(o).sort()).toEqual(CAMPOS_RESUMEN);
      }
    });

    it('GET /opportunities -> no modifica ninguna fila', async () => {
      const antes = await contarFilas();

      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set('x-investor-id', investorId);

      expect(res.status).toBe(200);
      expect(await contarFilas()).toEqual(antes);
    });
  });

  describe('CP-RF04-02: oportunidad inactiva fuera del listado', () => {
    it.each([
      ['a) estado closed', () => idCerrada],
      ['b) estado reserved', () => idReservada],
      ['c) eliminada lógicamente (deletedAt con estado available)', () => idEliminada],
    ])('%s -> no aparece en el listado', async (_nombre, obtenerId) => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/opportunities')
        .set('x-investor-id', investorId);

      const ids: string[] = res.body.map((o: { opportunityId: string }) => o.opportunityId);

      // Se comparan los datos juntos para que, si falla, la salida muestre todos.
      // "disponibleAparece" es el control: confirma que el listado no está vacío.
      expect({
        status: res.status,
        aparece: ids.includes(obtenerId()),
        disponibleAparece: ids.includes(idDisponible),
      }).toEqual({
        status: 200,
        aparece: false,
        disponibleAparece: true,
      });
    });
  });
});